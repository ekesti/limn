package limn

import (
	"iter"
	"math"
	"slices"
	"sync"
)

const maxEmbedDepth = 16

// ScanFunc tokenizes src by calling e.Emit for recognized spans.
// Unemitted gaps are automatically filled with the active default TokenKind.
type ScanFunc func(src string, e *Emitter)

// Grammar defines a language's name, aliases, and scanner function.
type Grammar struct {
	Name    string
	Aliases []string
	scan    ScanFunc
}

// NewGrammar constructs an immutable Grammar with a canonical name, scanner, and optional aliases.
func NewGrammar(name string, scan ScanFunc, aliases ...string) *Grammar {
	return &Grammar{
		Name:    asciiToLowerString(name),
		Aliases: append([]string(nil), aliases...),
		scan:    scan,
	}
}

// Registry is an immutable, goroutine-safe lookup table of Grammars by name and alias.
type Registry struct {
	byName   map[string]*Grammar
	grammars []*Grammar
}

// NewRegistry builds an immutable Registry from the provided grammars.
// Later grammars override earlier ones when names or aliases collide.
func NewRegistry(grammars ...*Grammar) *Registry {
	byName := make(map[string]*Grammar, len(grammars)*2)
	list := make([]*Grammar, 0, len(grammars))
	seen := make(map[string]int, len(grammars))

	for _, g := range grammars {
		if g == nil || g.Name == "" {
			continue
		}
		canon := asciiToLowerString(g.Name)
		if idx, ok := seen[canon]; ok {
			list[idx] = g
		} else {
			seen[canon] = len(list)
			list = append(list, g)
		}
		byName[canon] = g
		for _, alias := range g.Aliases {
			if alias != "" {
				byName[asciiToLowerString(alias)] = g
			}
		}
	}

	return &Registry{
		byName:   byName,
		grammars: list,
	}
}

// With returns a new Registry containing all grammars from r plus grammars (overriding on conflict).
func (r *Registry) With(grammars ...*Grammar) *Registry {
	if r == nil {
		return NewRegistry(grammars...)
	}
	merged := make([]*Grammar, 0, len(r.grammars)+len(grammars))
	merged = append(merged, r.grammars...)
	merged = append(merged, grammars...)
	return NewRegistry(merged...)
}

// Lookup finds a Grammar by canonical name or alias (ASCII case-insensitive, zero-alloc).
func (r *Registry) Lookup(name string) *Grammar {
	if r == nil || name == "" {
		return nil
	}
	if g := r.byName[name]; g != nil {
		return g
	}
	if len(name) <= 32 {
		var buf [32]byte
		hasUpper := false
		for i := 0; i < len(name); i++ {
			c := name[i]
			if c >= 'A' && c <= 'Z' {
				c += 'a' - 'A'
				hasUpper = true
			}
			buf[i] = c
		}
		if !hasUpper {
			return nil
		}
		return r.byName[string(buf[:len(name)])]
	}
	return r.byName[asciiToLowerString(name)]
}

// Names returns a sorted slice of canonical grammar names in the Registry.
func (r *Registry) Names() []string {
	if r == nil || len(r.grammars) == 0 {
		return nil
	}
	out := make([]string, len(r.grammars))
	for i, g := range r.grammars {
		out[i] = g.Name
	}
	slices.Sort(out)
	return out
}

// Emitter receives non-overlapping tokens from a ScanFunc and forwards them to the engine.
type Emitter struct {
	s     *sink
	base  uint32
	limit uint32
}

// Stopped reports whether the consumer requested early termination (e.g. from Tokens iterator).
func (e *Emitter) Stopped() bool {
	return e.s.stop
}

// CanStopEarly reports whether the active consumer supports early termination.
func (e *Emitter) CanStopEarly() bool {
	return e.s.fnSeq != nil
}

// Emit emits a token for byte range [start, end) relative to the current scanner slice.
func (e *Emitter) Emit(start, end int, kind TokenKind) {
	if start < end {
		e.s.emitBound(e.base, e.limit, start, end, kind)
	}
}

// Embed delegates src[start:end] to the named language in the active Registry.
// If the language is unavailable or nesting exceeds the limit, gaps default to fallbackKind.
func (e *Emitter) Embed(src string, start, end int, langName string, fallbackKind TokenKind) {
	var g *Grammar
	if e.s.reg != nil && langName != "" {
		g = e.s.reg.Lookup(langName)
	}
	e.EmbedGrammar(src, start, end, g, fallbackKind)
}

// EmbedGrammar delegates src[start:end] to g with defaultKind for unmatched regions.
func (e *Emitter) EmbedGrammar(src string, start, end int, g *Grammar, defaultKind TokenKind) {
	s := e.s
	if s.stop || start >= end {
		return
	}
	if start < 0 {
		start = 0
	}
	if end > len(src) {
		end = len(src)
	}
	if start >= end {
		return
	}
	absStart := e.base + uint32(start)
	absEnd := e.base + uint32(end)
	if absEnd > e.limit {
		absEnd = e.limit
	}
	if absStart < s.lastEnd {
		absStart = s.lastEnd
	}
	if absStart >= absEnd {
		return
	}

	s.fillGap(absStart)
	if g == nil || g.scan == nil || s.depth >= maxEmbedDepth {
		s.emitRaw(absStart, absEnd, defaultKind)
		s.lastEnd = absEnd
		return
	}

	prevKind := s.defaultKind
	s.defaultKind = defaultKind
	s.depth++
	child := &s.frames[s.depth]
	child.base = absStart
	child.limit = absEnd
	g.scan(src[start:end], child)
	s.depth--
	s.fillGap(absEnd)
	s.defaultKind = prevKind
}

// EmbedFunc delegates src[start:end] to a custom sub-scanner function.
func (e *Emitter) EmbedFunc(src string, start, end int, scan ScanFunc, defaultKind TokenKind) {
	s := e.s
	if s.stop || scan == nil || start >= end {
		return
	}
	if start < 0 {
		start = 0
	}
	if end > len(src) {
		end = len(src)
	}
	if start >= end {
		return
	}
	absStart := e.base + uint32(start)
	absEnd := e.base + uint32(end)
	if absEnd > e.limit {
		absEnd = e.limit
	}
	if absStart < s.lastEnd {
		absStart = s.lastEnd
	}
	if absStart >= absEnd {
		return
	}

	s.fillGap(absStart)
	if s.depth >= maxEmbedDepth {
		s.emitRaw(absStart, absEnd, defaultKind)
		s.lastEnd = absEnd
		return
	}
	prevKind := s.defaultKind
	s.defaultKind = defaultKind
	s.depth++
	child := &s.frames[s.depth]
	child.base = absStart
	child.limit = absEnd
	scan(src[start:end], child)
	s.depth--
	s.fillGap(absEnd)
	s.defaultKind = prevKind
}

const sinkBufSize = 128

type sink struct {
	root        Emitter
	frames      [maxEmbedDepth + 1]Emitter
	reg         *Registry
	srcLen      uint32
	lastEnd     uint32
	depth       int
	defaultKind TokenKind
	hasPending  bool
	pending     Token
	buf         [sinkBufSize]Token
	n           int
	hasDst      bool
	dst         []Token
	fnEach      func(Token)
	fnSeq       func(Token) bool
	stop        bool
}

var sinkPool = sync.Pool{
	New: func() any {
		s := new(sink)
		s.root.s = s
		for i := range s.frames {
			s.frames[i].s = s
		}
		return s
	},
}

func (s *sink) emitBound(base, limit uint32, start, end int, kind TokenKind) {
	if s.stop {
		return
	}
	if start < 0 {
		start = 0
	}
	absStart := base + uint32(start)
	absEnd := base + uint32(end)
	if absEnd > limit {
		absEnd = limit
	}
	if absStart < s.lastEnd {
		absStart = s.lastEnd
	}
	if absStart >= absEnd {
		return
	}

	if absStart > s.lastEnd {
		gapEnd := absStart
		gapKind := s.defaultKind
		if s.hasPending {
			if s.pending.Kind == gapKind && s.pending.End == s.lastEnd {
				s.pending.End = gapEnd
			} else {
				s.buf[s.n] = s.pending
				s.n++
				if s.n == sinkBufSize {
					s.flushBuf()
					if s.stop {
						return
					}
				}
				s.pending = Token{Start: s.lastEnd, End: gapEnd, Kind: gapKind}
			}
		} else {
			s.pending = Token{Start: s.lastEnd, End: gapEnd, Kind: gapKind}
			s.hasPending = true
		}
	}

	if s.hasPending {
		if s.pending.Kind == kind && s.pending.End == absStart {
			s.pending.End = absEnd
			s.lastEnd = absEnd
			return
		}
		s.buf[s.n] = s.pending
		s.n++
		if s.n == sinkBufSize {
			s.flushBuf()
			if s.stop {
				return
			}
		}
	}
	s.pending = Token{Start: absStart, End: absEnd, Kind: kind}
	s.hasPending = true
	s.lastEnd = absEnd
}

func (s *sink) emitRaw(start, end uint32, kind TokenKind) {
	if start >= end {
		return
	}
	s.pushToken(Token{Start: start, End: end, Kind: kind})
}

func (s *sink) fillGap(upTo uint32) {
	if s.stop || upTo <= s.lastEnd {
		return
	}
	if upTo > s.srcLen {
		upTo = s.srcLen
	}
	if upTo > s.lastEnd {
		s.pushToken(Token{Start: s.lastEnd, End: upTo, Kind: s.defaultKind})
		s.lastEnd = upTo
	}
}

func (s *sink) pushToken(tok Token) {
	if s.hasPending {
		if s.pending.Kind == tok.Kind && s.pending.End == tok.Start {
			s.pending.End = tok.End
			return
		}
		s.buf[s.n] = s.pending
		s.n++
		if s.n == sinkBufSize {
			s.flushBuf()
		}
	}
	s.pending = tok
	s.hasPending = true
}

func (s *sink) flushBuf() {
	if s.n == 0 || s.stop {
		s.n = 0
		return
	}
	switch {
	case s.hasDst:
		s.dst = append(s.dst, s.buf[:s.n]...)
	case s.fnEach != nil:
		for i := 0; i < s.n; i++ {
			s.fnEach(s.buf[i])
		}
	case s.fnSeq != nil:
		for i := 0; i < s.n; i++ {
			if !s.fnSeq(s.buf[i]) {
				s.stop = true
				break
			}
		}
	}
	s.n = 0
}

func (s *sink) finish() {
	if !s.stop && s.lastEnd < s.srcLen {
		s.pushToken(Token{Start: s.lastEnd, End: s.srcLen, Kind: s.defaultKind})
		s.lastEnd = s.srcLen
	}
	if !s.stop && s.hasPending {
		s.buf[s.n] = s.pending
		s.n++
		s.hasPending = false
	}
	s.flushBuf()
}

func runScan(src string, g *Grammar, reg *Registry, hasDst bool, dst []Token, fnEach func(Token), fnSeq func(Token) bool) []Token {
	if len(src) == 0 || uint64(len(src)) > math.MaxUint32 {
		return dst
	}
	s := sinkPool.Get().(*sink)
	s.root.base = 0
	s.root.limit = uint32(len(src))
	s.reg = reg
	s.srcLen = uint32(len(src))
	s.lastEnd = 0
	s.depth = 0
	s.defaultKind = Plain
	s.hasPending = false
	s.n = 0
	s.hasDst = hasDst
	s.dst = dst
	s.fnEach = fnEach
	s.fnSeq = fnSeq
	s.stop = false

	if g != nil && g.scan != nil {
		g.scan(src, &s.root)
	}
	s.finish()
	out := s.dst

	// Clear references before returning to pool to avoid pinning caller memory.
	s.reg = nil
	s.hasDst = false
	s.dst = nil
	s.fnEach = nil
	s.fnSeq = nil
	sinkPool.Put(s)
	return out
}

// EachToken streams tokens for src using g (and reg for embedded sub-languages).
// Plain text is produced for any unmatched gaps, guaranteeing full contiguous coverage.
func EachToken(src string, g *Grammar, reg *Registry, fn func(Token)) {
	if fn == nil || len(src) == 0 {
		return
	}
	runScan(src, g, reg, false, nil, fn, nil)
}

// Tokens returns a Go 1.23+ iterator yielding tokens for src.
func Tokens(src string, g *Grammar, reg *Registry) iter.Seq[Token] {
	return func(yield func(Token) bool) {
		if len(src) == 0 {
			return
		}
		runScan(src, g, reg, false, nil, nil, yield)
	}
}

// TokenizeAppend appends tokens for src onto dst and returns the resulting slice.
// Reusing dst across calls yields zero heap allocations.
func TokenizeAppend(dst []Token, src string, g *Grammar, reg *Registry) []Token {
	if len(src) == 0 {
		return dst
	}
	return runScan(src, g, reg, true, dst, nil, nil)
}

// Tokenize tokenizes src into a newly allocated slice of tokens.
func Tokenize(src string, g *Grammar, reg *Registry) []Token {
	if len(src) == 0 {
		return nil
	}
	est := len(src)/6 + 4
	if est > 4096 {
		est = 4096
	}
	dst := make([]Token, 0, est)
	return TokenizeAppend(dst, src, g, reg)
}

// EachToken streams tokens for the named language in r, falling back to Plain if unknown.
func (r *Registry) EachToken(src, lang string, fn func(Token)) {
	EachToken(src, r.Lookup(lang), r, fn)
}

// Tokens returns an iterator over tokens for the named language in r.
func (r *Registry) Tokens(src, lang string) iter.Seq[Token] {
	return Tokens(src, r.Lookup(lang), r)
}

// TokenizeAppend appends tokens for the named language in r onto dst.
func (r *Registry) TokenizeAppend(dst []Token, src, lang string) []Token {
	return TokenizeAppend(dst, src, r.Lookup(lang), r)
}

// Tokenize returns tokens for the named language in r.
func (r *Registry) Tokenize(src, lang string) []Token {
	return Tokenize(src, r.Lookup(lang), r)
}
