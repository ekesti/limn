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

const (
	inlineStackCap          = 6
	inlineLenSpill    uint8 = 0x0f
	customModePlusOne uint8 = 0xff
)

// Checkpoint is an opaque, immutable scanner state captured at a safe line start
// (offset 0 or immediately after '\n'). The zero value represents the initial
// start-of-document state. Checkpoints are directly comparable with ==.
type Checkpoint struct {
	modePlusOne uint8
	inlineLen   uint8
	inlineStack [inlineStackCap]uint8
	extra       string
}

// IsInitial reports whether c is the start-of-document checkpoint.
func (c Checkpoint) IsInitial() bool {
	return c.modePlusOne == 0 && c.extra == ""
}

// Equal reports whether c and other represent the same scanner state.
func (c Checkpoint) Equal(other Checkpoint) bool {
	return c == other
}

func makeCheckpoint(startMode, mode uint8, stack []byte, frames []string) Checkpoint {
	if len(frames) == 0 && len(stack) == 0 && mode == startMode {
		return Checkpoint{}
	}
	cp := Checkpoint{modePlusOne: mode + 1}
	if len(stack) <= inlineStackCap {
		cp.inlineLen = uint8(len(stack))
		copy(cp.inlineStack[:], stack)
	} else {
		cp.inlineLen = inlineLenSpill
	}
	if len(frames) == 0 && cp.inlineLen != inlineLenSpill {
		return cp
	}
	var b []byte
	if cp.inlineLen == inlineLenSpill {
		b = append(b, uint8(len(stack)))
		b = append(b, stack...)
	} else {
		b = append(b, 0)
	}
	b = append(b, uint8(len(frames)))
	for _, fr := range frames {
		b = append(b, byte(len(fr)), byte(len(fr)>>8))
		b = append(b, fr...)
	}
	cp.extra = string(b)
	return cp
}

func makeCustomCheckpoint(state []byte) Checkpoint {
	if len(state) == 0 {
		return Checkpoint{}
	}
	cp := Checkpoint{modePlusOne: customModePlusOne}
	if len(state) <= inlineStackCap {
		cp.inlineLen = uint8(len(state))
		copy(cp.inlineStack[:], state)
		return cp
	}
	cp.inlineLen = inlineLenSpill
	cp.extra = string(state)
	return cp
}

func (c Checkpoint) customState() []byte {
	if c.modePlusOne != customModePlusOne {
		return nil
	}
	if c.inlineLen == inlineLenSpill {
		return []byte(c.extra)
	}
	out := make([]byte, c.inlineLen)
	copy(out, c.inlineStack[:c.inlineLen])
	return out
}

func unpackCheckpoint(cp Checkpoint, startMode uint8) (mode uint8, stack []byte, frames []string) {
	if cp.modePlusOne == 0 || cp.modePlusOne == customModePlusOne {
		return startMode, nil, nil
	}
	mode = cp.modePlusOne - 1
	l := cp.inlineLen
	if l != inlineLenSpill && l > 0 {
		stack = cp.inlineStack[:l]
	}
	if cp.extra == "" {
		return mode, stack, nil
	}
	ex := cp.extra
	sLen := int(ex[0])
	pos := 1
	if l == inlineLenSpill {
		stack = []byte(ex[pos : pos+sLen])
		pos += sLen
	}
	nFrames := int(ex[pos])
	pos++
	if nFrames == 0 {
		return mode, stack, nil
	}
	frames = make([]string, nFrames)
	for i := range frames {
		fl := int(ex[pos]) | int(ex[pos+1])<<8
		pos += 2
		frames[i] = ex[pos : pos+fl]
		pos += fl
	}
	return mode, stack, frames
}

// Emitter receives non-overlapping tokens from a ScanFunc and forwards them to the engine.
type Emitter struct {
	s              *sink
	base           uint32
	limit          uint32
	resumed        bool
	embedLineStart bool
}

// Stopped reports whether the consumer requested early termination (e.g. from Tokens iterator or ScanFrom).
func (e *Emitter) Stopped() bool {
	return e.s.stop
}

// Resumed reports whether this scanner slice was resumed mid-document (offset > 0).
func (e *Emitter) Resumed() bool {
	return e.resumed
}

// WantsCheckpoints reports whether the active top-level scan is collecting line-start checkpoints
// (i.e. inside ScanFrom at embed depth 0).
func (e *Emitter) WantsCheckpoints() bool {
	return e.s.depth == 0 && e.s.cpActive && e.s.cpSuppress == 0
}

// ResumeState returns the custom scanner state bytes carried by the Checkpoint passed to
// ScanFrom, or nil when starting from the initial state or during an embedded scan.
func (e *Emitter) ResumeState() []byte {
	if e.s.depth > 0 || !e.s.hasResume {
		return nil
	}
	return e.s.resumeCP.customState()
}

// Checkpoint reports a resumable custom scanner state at byte offset relative to the current
// scanner slice (typically immediately after '\n'). Must be called before emitting tokens at or
// past offset (calls with offset behind already-emitted tokens are ignored). It flushes all
// pending tokens before offset, delivers a Checkpoint carrying state (with empty state normalized
// to the initial Checkpoint) to the ScanFrom callback, and returns false if early stop was requested.
func (e *Emitter) Checkpoint(offset int, state []byte) bool {
	s := e.s
	if s.stop {
		return false
	}
	if !e.WantsCheckpoints() {
		return true
	}
	maxRel := int(e.limit - e.base)
	rel := max(0, min(offset, maxRel))
	absPos := e.base + uint32(rel)
	if absPos < s.lastEnd {
		return true
	}
	s.fillGap(absPos)
	s.flushAll()
	if s.stop {
		return false
	}
	cp := makeCustomCheckpoint(state)
	if s.fnCP != nil && !s.fnCP(int(absPos), cp) {
		s.stop = true
		return false
	}
	return true
}

// CheckpointsActive reports whether the current scan is collecting line-start checkpoints.
func (e *Emitter) CheckpointsActive() bool {
	return e.s.cpActive && e.s.cpSuppress == 0
}

// SetResume schedules a nested resume checkpoint for an embedded child scan.
func (e *Emitter) SetResume(cp Checkpoint, frameIdx int) {
	e.s.resumeCP = cp
	e.s.resumeFrameIdx = frameIdx
	e.s.hasResume = true
}

// TakeResume pops the pending Checkpoint and frame index, if any.
func (e *Emitter) TakeResume() (Checkpoint, int, bool) {
	s := e.s
	if !s.hasResume || s.cpSuppress > 0 {
		return Checkpoint{}, 0, false
	}
	s.hasResume = false
	return s.resumeCP, s.resumeFrameIdx, true
}

// UnpackCheckpoint decodes leaf mode, stack, and embed frames from cp.
func UnpackCheckpoint(cp Checkpoint, startMode uint8) (mode uint8, stack []byte, frames []string) {
	return unpackCheckpoint(cp, startMode)
}

// EmbedAtLineStart reports whether this child embed started immediately after '\n'.
func (e *Emitter) EmbedAtLineStart() bool {
	return e.embedLineStart
}

// EmitCheckpoint flushes tokens up to relPos and notifies the ScanFrom checkpoint callback.
// Returns false if the consumer requested early termination.
func (e *Emitter) EmitCheckpoint(relPos int, startMode, mode uint8, stack []byte) bool {
	s := e.s
	absPos := e.base + uint32(relPos)
	if s.hasLastCP && s.lastCPAbs == absPos {
		return true
	}
	s.fillGap(absPos)
	s.flushAll()
	if s.stop {
		return false
	}
	if !s.cpActive || s.cpSuppress > 0 {
		return true
	}
	s.hasLastCP = true
	s.lastCPAbs = absPos
	cp := makeCheckpoint(startMode, mode, stack, s.activeFrames)
	if s.fnCP != nil && !s.fnCP(int(absPos), cp) {
		s.stop = true
		return false
	}
	return true
}

// Emit emits a token for byte range [start, end) relative to the current scanner slice.
func (e *Emitter) Emit(start, end int, kind TokenKind) {
	if start < end {
		e.s.emitBound(e.base, e.limit, start, end, kind)
	}
}

// EmitVM emits a non-overlapping, in-bounds token produced by the internal VM.
// Callers must guarantee 0 <= start < end <= len(src) and base+start >= lastEnd.
func (e *Emitter) EmitVM(start, end int, kind TokenKind) {
	s := e.s
	if s.stop {
		return
	}
	s.emitFast(e.base+uint32(start), e.base+uint32(end), kind)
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
	e.embedInner(src, start, end, scan, fallbackKind, false, "")
}

// EmbedTracked delegates src[start:end] to g (or scan if g is nil). When frame is non-empty,
// it is pushed onto the active checkpoint stack so checkpoints inside the child scan can be resumed.
func (e *Emitter) EmbedTracked(src string, start, end int, g *Grammar, scan ScanFunc, fallbackKind TokenKind, resumed bool, frame string) {
	if g != nil && scan == nil {
		scan = g.scan
	}
	e.embedInner(src, start, end, scan, fallbackKind, resumed, frame)
}

func (e *Emitter) embedInner(src string, start, end int, scan ScanFunc, fallbackKind TokenKind, resumed bool, frame string) {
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
	if frame != "" {
		s.activeFrames = append(s.activeFrames, frame)
	} else {
		s.cpSuppress++
	}
	child := &s.frames[s.depth]
	child.base = absStart
	child.limit = absEnd
	child.resumed = resumed
	child.embedLineStart = !resumed && start > 0 && src[start-1] == '\n'
	scan(src[start:end], child)
	if frame != "" {
		s.activeFrames = s.activeFrames[:len(s.activeFrames)-1]
	} else {
		s.cpSuppress--
	}
	s.depth--
	s.fillGap(absEnd)
	s.defaultKind = prevKind
}

const sinkBufSize = 256

type sink struct {
	frames         [maxEmbedDepth + 1]Emitter
	reg            *Registry
	srcLen         uint32
	lastEnd        uint32
	depth          int
	defaultKind    TokenKind
	buf            [sinkBufSize]Token
	n              uint
	hasDst         bool
	dst            []Token
	fnEach         func(Token)
	fnSeq          func(Token) bool
	fnCP           func(int, Checkpoint) bool
	stop           bool
	cpActive       bool
	cpSuppress     int
	hasLastCP      bool
	lastCPAbs      uint32
	hasResume      bool
	resumeCP       Checkpoint
	resumeFrameIdx int
	activeFrames   []string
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
	s.emitFast(absStart, absEnd, kind)
}

func (s *sink) emitFast(absStart, absEnd uint32, kind TokenKind) {
	n := s.n
	if n >= sinkBufSize-1 {
		if s.flushKeepLast() {
			return
		}
		n = 1
	}
	if absStart > s.lastEnd {
		def := s.defaultKind
		end := absStart
		if kind == def {
			end = absEnd
		}
		if n > 0 && s.buf[n-1].Kind == def {
			s.buf[n-1].End = end
		} else {
			s.buf[n] = Token{Start: s.lastEnd, End: end, Kind: def}
			n++
		}
		if kind != def {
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

func (s *sink) flushAll() {
	if !s.stop && s.n > 0 {
		s.flushSlice(s.buf[:s.n])
	}
	s.n = 0
}

func (s *sink) finish() {
	if !s.stop && s.lastEnd < s.srcLen {
		s.pushToken(Token{Start: s.lastEnd, End: s.srcLen, Kind: s.defaultKind})
		s.lastEnd = s.srcLen
	}
	s.flushAll()
}

func runScan(
	src string,
	baseOffset int,
	cp Checkpoint,
	g *Grammar,
	reg *Registry,
	hasDst bool,
	dst []Token,
	fnEach func(Token),
	fnSeq func(Token) bool,
	fnCP func(int, Checkpoint) bool,
) []Token {
	if len(src) == 0 || baseOffset < 0 || uint64(baseOffset)+uint64(len(src)) > math.MaxUint32 {
		return dst
	}
	base := uint32(baseOffset)
	limit := uint32(baseOffset + len(src))
	s := sinkPool.Get().(*sink)
	s.frames[0].base = base
	s.frames[0].limit = limit
	s.frames[0].resumed = baseOffset > 0
	s.frames[0].embedLineStart = false
	s.reg = reg
	s.srcLen = limit
	s.lastEnd = base
	s.depth = 0
	s.defaultKind = Plain
	s.n = 0
	s.hasDst = hasDst
	s.dst = dst
	s.fnEach = fnEach
	s.fnSeq = fnSeq
	s.fnCP = fnCP
	s.stop = false
	s.cpActive = fnCP != nil
	s.cpSuppress = 0
	s.hasLastCP = false
	s.hasResume = !cp.IsInitial()
	s.resumeCP = cp
	s.resumeFrameIdx = 0
	s.activeFrames = s.activeFrames[:0]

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
	s.fnCP = nil
	s.cpActive = false
	s.hasResume = false
	s.resumeCP = Checkpoint{}
	if len(s.activeFrames) > 0 {
		clear(s.activeFrames)
		s.activeFrames = s.activeFrames[:0]
	}
	sinkPool.Put(s)
	return out
}

// EachToken streams tokens for src using g (and reg for embedded sub-languages).
// Plain text is produced for any unmatched gaps, guaranteeing full contiguous coverage.
func EachToken(src string, g *Grammar, reg *Registry, fn func(Token)) {
	if fn == nil {
		return
	}
	runScan(src, 0, Checkpoint{}, g, reg, false, nil, fn, nil, nil)
}

// Tokens returns a Go 1.23+ iterator yielding tokens for src.
func Tokens(src string, g *Grammar, reg *Registry) iter.Seq[Token] {
	return func(yield func(Token) bool) {
		runScan(src, 0, Checkpoint{}, g, reg, false, nil, nil, yield, nil)
	}
}

// TokenizeAppend appends tokens for src onto dst and returns the resulting slice.
// Reusing dst across calls yields zero heap allocations.
func TokenizeAppend(dst []Token, src string, g *Grammar, reg *Registry) []Token {
	return runScan(src, 0, Checkpoint{}, g, reg, true, dst, nil, nil, nil)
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

// ScanFrom incrementally scans tail (starting at byte offset baseOffset in the
// full document) resuming from cp, emitting tokens with absolute byte offsets.
// onCheckpoint, if non-nil, is called at each safe line start after a newline;
// returning false stops scanning immediately with all prior tokens delivered.
func ScanFrom(
	tail string,
	baseOffset int,
	cp Checkpoint,
	g *Grammar,
	reg *Registry,
	onToken func(Token),
	onCheckpoint func(offset int, cp Checkpoint) bool,
) {
	runScan(tail, baseOffset, cp, g, reg, false, nil, onToken, nil, onCheckpoint)
}

// ScanFrom incrementally scans tail for the named language in r.
func (r *Registry) ScanFrom(
	tail string,
	baseOffset int,
	cp Checkpoint,
	lang string,
	onToken func(Token),
	onCheckpoint func(offset int, cp Checkpoint) bool,
) {
	ScanFrom(tail, baseOffset, cp, r.Lookup(lang), r, onToken, onCheckpoint)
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
