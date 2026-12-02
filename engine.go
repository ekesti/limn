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
	name    string
	aliases []string
	scan    ScanFunc
}

// NewGrammar constructs an immutable Grammar with a canonical name, scanner, and optional aliases.
func NewGrammar(name string, scan ScanFunc, aliases ...string) *Grammar {
	return &Grammar{
		name:    asciiToLowerString(name),
		aliases: append([]string(nil), aliases...),
		scan:    scan,
	}
}

// Name returns the canonical lowercase name of the grammar.
func (g *Grammar) Name() string {
	return g.name
}

// Aliases returns a copy of the registered aliases for the grammar.
func (g *Grammar) Aliases() []string {
	return slices.Clone(g.aliases)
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
		if g == nil || g.name == "" {
			continue
		}
		canon := g.name
		if idx, ok := seen[canon]; ok {
			list[idx] = g
		} else {
			seen[canon] = len(list)
			list = append(list, g)
		}
		byName[canon] = g
		for _, alias := range g.aliases {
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
		out[i] = g.name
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

// Emit emits a token for byte range [start, end) relative to the current scanner slice.
func (e *Emitter) Emit(start, end int, kind TokenKind) {
	if start < end {
		e.s.emitBound(e.base, e.limit, start, end, kind)
	}
}

// Lookup finds a Grammar by canonical name or alias in the active Registry.
func (e *Emitter) Lookup(name string) *Grammar {
	return e.s.reg.Lookup(name)
}

// Embed delegates src[start:end] to g with fallbackKind for unmatched gaps or nil/max-depth fallback.
func (e *Emitter) Embed(src string, start, end int, g *Grammar, fallbackKind TokenKind) {
	var scan ScanFunc
	if g != nil {
		scan = g.scan
	}
	e.EmbedFunc(src, start, end, scan, fallbackKind)
}

// EmbedFunc delegates src[start:end] to scan with fallbackKind for unmatched gaps or nil/max-depth fallback.
func (e *Emitter) EmbedFunc(src string, start, end int, scan ScanFunc, fallbackKind TokenKind) {
	s := e.s
	start = max(start, 0)
	end = min(end, len(src))
	if s.stop || start >= end {
		return
	}
	absStart := max(e.base+uint32(start), s.lastEnd)
	absEnd := min(e.base+uint32(end), e.limit)
	if absStart >= absEnd {
		return
	}

	s.fillGap(absStart)
	if scan == nil || s.depth >= maxEmbedDepth {
		s.pushToken(Token{Start: absStart, End: absEnd, Kind: fallbackKind})
		s.lastEnd = absEnd
		return
	}

	prevKind := s.defaultKind
	s.defaultKind = fallbackKind
	s.depth++
	child := &s.frames[s.depth]
	child.base = absStart
	child.limit = absEnd
	scan(src[start:end], child)
	s.depth--
	s.fillGap(absEnd)
	s.defaultKind = prevKind
}

const sinkBufSize = 256

type sink struct {
	frames      [maxEmbedDepth + 1]Emitter
	reg         *Registry
	srcLen      uint32
	lastEnd     uint32
	depth       int
	defaultKind TokenKind
	buf         [sinkBufSize]Token
	n           uint
	hasDst      bool
	dst         []Token
	fnEach      func(Token)
	fnSeq       func(Token) bool
	stop        bool
}

var sinkPool = sync.Pool{
	New: func() any {
		s := new(sink)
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

	n := s.n
	if n >= sinkBufSize-1 {
		if s.flushKeepLast() {
			return
		}
		n = 1
	}

	if absStart > s.lastEnd {
		def := s.defaultKind
		if kind == def {
			if n > 0 && s.buf[n-1].Kind == def {
				s.buf[n-1].End = absEnd
			} else {
				s.buf[n] = Token{Start: s.lastEnd, End: absEnd, Kind: def}
				n++
			}
		} else {
			if n > 0 && s.buf[n-1].Kind == def {
				s.buf[n-1].End = absStart
			} else {
				s.buf[n] = Token{Start: s.lastEnd, End: absStart, Kind: def}
				n++
			}
			s.buf[n] = Token{Start: absStart, End: absEnd, Kind: kind}
			n++
		}
	} else if n > 0 && s.buf[n-1].Kind == kind {
		s.buf[n-1].End = absEnd
	} else {
		s.buf[n] = Token{Start: absStart, End: absEnd, Kind: kind}
		n++
	}
	s.n = n
	s.lastEnd = absEnd
}

func (s *sink) fillGap(upTo uint32) {
	upTo = min(upTo, s.srcLen)
	if s.stop || upTo <= s.lastEnd {
		return
	}
	s.pushToken(Token{Start: s.lastEnd, End: upTo, Kind: s.defaultKind})
	s.lastEnd = upTo
}

func (s *sink) pushToken(tok Token) {
	if s.n > 0 && s.buf[s.n-1].Kind == tok.Kind && s.buf[s.n-1].End == tok.Start {
		s.buf[s.n-1].End = tok.End
		return
	}
	if s.n >= sinkBufSize {
		if s.flushKeepLast() {
			return
		}
	}
	s.buf[s.n] = tok
	s.n++
}

func (s *sink) flushSlice(toks []Token) {
	if len(toks) == 0 || s.stop {
		return
	}
	switch {
	case s.hasDst:
		s.dst = append(s.dst, toks...)
	case s.fnEach != nil:
		for _, tok := range toks {
			s.fnEach(tok)
		}
	case s.fnSeq != nil:
		for _, tok := range toks {
			if !s.fnSeq(tok) {
				s.stop = true
				break
			}
		}
	}
}

func (s *sink) flushKeepLast() bool {
	if s.n <= 1 {
		return s.stop
	}
	last := s.buf[s.n-1]
	s.flushSlice(s.buf[:s.n-1])
	if s.stop {
		s.n = 0
		return true
	}
	s.buf[0] = last
	s.n = 1
	return false
}

func (s *sink) finish() {
	if !s.stop && s.lastEnd < s.srcLen {
		s.pushToken(Token{Start: s.lastEnd, End: s.srcLen, Kind: s.defaultKind})
		s.lastEnd = s.srcLen
	}
	if !s.stop && s.n > 0 {
		s.flushSlice(s.buf[:s.n])
	}
	s.n = 0
}

func runScan(src string, g *Grammar, reg *Registry, hasDst bool, dst []Token, fnEach func(Token), fnSeq func(Token) bool) []Token {
	if len(src) == 0 || uint64(len(src)) > math.MaxUint32 {
		return dst
	}
	s := sinkPool.Get().(*sink)
	s.frames[0].base = 0
	s.frames[0].limit = uint32(len(src))
	s.reg = reg
	s.srcLen = uint32(len(src))
	s.lastEnd = 0
	s.depth = 0
	s.defaultKind = Plain
	s.n = 0
	s.hasDst = hasDst
	s.dst = dst
	s.fnEach = fnEach
	s.fnSeq = fnSeq
	s.stop = false

	if g != nil && g.scan != nil {
		g.scan(src, &s.frames[0])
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
	if fn == nil {
		return
	}
	runScan(src, g, reg, false, nil, fn, nil)
}

// Tokens returns a Go 1.23+ iterator yielding tokens for src.
func Tokens(src string, g *Grammar, reg *Registry) iter.Seq[Token] {
	return func(yield func(Token) bool) {
		runScan(src, g, reg, false, nil, nil, yield)
	}
}

// TokenizeAppend appends tokens for src onto dst and returns the resulting slice.
// Reusing dst across calls yields zero heap allocations.
func TokenizeAppend(dst []Token, src string, g *Grammar, reg *Registry) []Token {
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

func asciiToLowerString(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] >= 'A' && s[i] <= 'Z' {
			b := []byte(s)
			for j := i; j < len(b); j++ {
				if b[j] >= 'A' && b[j] <= 'Z' {
					b[j] += 'a' - 'A'
				}
			}
			return string(b)
		}
	}
	return s
}
