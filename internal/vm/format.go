package vm

import (
	"sync"

	"github.com/ekesti/limn"
)

// OnceGrammar lazily initializes and caches a compiled Grammar without package init().
type OnceGrammar struct {
	once sync.Once
	g    *limn.Grammar
}

// Get returns the cached Grammar, calling build once on first access.
func (o *OnceGrammar) Get(build func() *limn.Grammar) *limn.Grammar {
	o.once.Do(func() { o.g = build() })
	return o.g
}

// WordGroupSpec associates a TokenKind with space-separated words.
type WordGroupSpec struct {
	Kind  limn.TokenKind
	Words string
}

// WordTableSpec defines a compiled WordTable for a language grammar.
type WordTableSpec struct {
	FoldCase bool
	Base     uint8
	Groups   []WordGroupSpec
}

// Pool holds group-shared flat string, mask, and pattern bytecode pools.
type Pool struct {
	Strings []string
	Masks   []string
	PatCode string

	once  sync.Once
	masks []bitMask
}

func (p *Pool) compiledMasks() []bitMask {
	p.once.Do(func() {
		p.masks = make([]bitMask, len(p.Masks))
		for i, ms := range p.Masks {
			p.masks[i] = makeBitMask(ms)
		}
	})
	return p.masks
}

// Spec holds precompiled V2 bytecode and pools for a VM-driven language grammar.
type Spec struct {
	Name      string
	Aliases   []string
	StartMode uint8
	Pool      *Pool
	Tables    []WordTableSpec
	Embeds    []func() *limn.Grammar
	Code      string
}

// V2 rule, pattern, flag, transition, and dispatch action constants.
const (
	opLit, opWord, opNumber, opQuoted, opComment, opPat uint8 = 0, 1, 2, 3, 4, 5

	patOpRet             uint8 = 0
	patOpByte            uint8 = 1
	patOpLit             uint8 = 2
	patOpLitFold         uint8 = 3
	patOpClass           uint8 = 4
	patOpSpan0           uint8 = 5
	patOpSpan1           uint8 = 6
	patOpSpanRange       uint8 = 7
	patOpAnyUtf8         uint8 = 8
	patOpAssert          uint8 = 9
	patOpChoice8         uint8 = 10
	patOpChoice16        uint8 = 11
	patOpCommit8         uint8 = 12
	patOpCommit16        uint8 = 13
	patOpLook            uint8 = 14
	patOpMark            uint8 = 15
	patOpEmitCur         uint8 = 16
	patOpEmitSpan        uint8 = 17
	patOpEmitTable       uint8 = 18
	patOpEmbed           uint8 = 19
	patOpBalanced        uint8 = 20
	patOpUntil           uint8 = 21
	patOpScanDelimClose  uint8 = 22
	patOpScanLineClose   uint8 = 23
	patOpScanIndentBlock uint8 = 24
	patOpSetLimit        uint8 = 25
	patOpStdNum          uint8 = 26
	patOpScanEscape      uint8 = 27

	hdrAtLineStart uint8 = 1 << 0
	hdrPrevMask    uint8 = 1 << 1
	hdrPrevInvert  uint8 = 1 << 2
	hdrTrans       uint8 = 1 << 3

	lfCaseInsensitive   uint8 = 1 << 0
	lfRequireSpaceAfter uint8 = 1 << 1
	lfHasNextMask       uint8 = 1 << 2
	lfInlineBytes       uint8 = 1 << 3

	wfRequireTableHit uint8 = 1 << 0
	wfCallParen       uint8 = 1 << 1
	wfCamelType       uint8 = 1 << 2
	wfHasFallback     uint8 = 1 << 3
	wfHasWordTrans    uint8 = 1 << 4
	wfHasKindTrans    uint8 = 1 << 5

	wcBeforeTable, wcOnTableHit, wcOnFallback uint8 = 0, 1, 2
	wcConsume                                 uint8 = 1 << 2
	wcNoSpace                                 uint8 = 1 << 3
	wcHasTrans                                uint8 = 1 << 4

	nfDotLeading uint8 = 1 << 0
	nfHasSuffix  uint8 = 1 << 1

	qEscNone, qEscBackslashSkip, qEscBackslash, qEscDoubled uint8 = 0, 1, 2, 3
	qfEscMask                                               uint8 = 3
	qfMultiline                                             uint8 = 1 << 2
	qfTriple                                                uint8 = 1 << 3
	qfHasPrefix                                             uint8 = 1 << 4
	qfPrefixFold                                            uint8 = 1 << 5
	qfHasEscFlags                                           uint8 = 1 << 6

	escHex2   uint8 = 1 << 0
	escU4     uint8 = 1 << 1
	escU8     uint8 = 1 << 2
	escUBrace uint8 = 1 << 3
	escOct3   uint8 = 1 << 4

	cfBlock  uint8 = 1 << 0
	cfNested uint8 = 1 << 1

	mfSkipSpaces      uint8 = 1 << 0
	mfHasDefaultKind  uint8 = 1 << 1
	mfHasNewlineTrans uint8 = 1 << 2
	mfHasDefaultTrans uint8 = 1 << 3

	lcStripSpace  uint8 = 1 << 0
	lcStripTab    uint8 = 1 << 1
	lcAllowTrail  uint8 = 1 << 2
	lcFenceRepeat uint8 = 1 << 3

	trStay, trSet, trPush, trPop, trReset, trPopReconsume, trPushRet, trSetReconsume uint8 = 0, 1, 2, 3, 4, 5, 6, 7

	// 11-category locally built 256-byte mode dispatch actions.
	actSkipWS         uint8 = 0
	actSkipWSNL       uint8 = 1
	actDefaultRun     uint8 = 2
	actNewline        uint8 = 3
	actPopReconsume   uint8 = 4
	actIdent          uint8 = 5
	actEmitSingleBase uint8 = 6
	actEmitTransBase  uint8 = 23
	actGuardBase      uint8 = 39
	actDirectBase     uint8 = 55
	actChainBase      uint8 = 224

	maxEmitTransSlots = int(actGuardBase - actEmitTransBase)
	maxGuardSlots     = int(actDirectBase - actGuardBase)
	maxDirectRules    = int(actChainBase - actDirectBase)

	sentinelIdent limn.TokenKind = 0xff
	noMask        uint8          = 0xff
	noRule        uint8          = 0xff
	noTable       uint8          = 0xff
	noStopFast    uint8          = 0xff
)

type bitMask [4]uint64

func makeBitMask(ranges string) bitMask {
	var m bitMask
	for i := 0; i+1 < len(ranges); i += 2 {
		for b := int(ranges[i]); b <= int(ranges[i+1]); b++ {
			m[b>>6] |= 1 << (uint(b) & 63)
		}
	}
	return m
}

func (m *bitMask) has(b byte) bool { return m[b>>6]&(1<<(b&63)) != 0 }
func (m *bitMask) set(b byte)      { m[b>>6] |= 1 << (b & 63) }
func (m *bitMask) empty() bool     { return (m[0] | m[1] | m[2] | m[3]) == 0 }
func (m *bitMask) or(o *bitMask) {
	m[0] |= o[0]
	m[1] |= o[1]
	m[2] |= o[2]
	m[3] |= o[3]
}

func (m *bitMask) setFold(b byte, fold bool) {
	m.set(b)
	if fold {
		if b >= 'a' && b <= 'z' {
			m.set(b - ('a' - 'A'))
		} else if b >= 'A' && b <= 'Z' {
			m.set(b + ('a' - 'A'))
		}
	}
}

type vmTrans struct {
	op, mode, retMode uint8
}

type vmWordTrans struct {
	word  string
	trans vmTrans
}

type vmWordCheck struct {
	when, skipTable, guardMask uint8
	kind                       limn.TokenKind
	consume, noSpace           bool
	patOff                     uint16
	trans                      vmTrans
}

type ruleRef struct {
	op, sub, hdr uint8
}

type litRule struct {
	hdr, prevMask, flags, nextMask uint8
	emit                           limn.TokenKind
	trans                          vmTrans
	lits                           []string
}

type wordRule struct {
	hdr, prevMask, flags, contMask, tableIdx uint8
	fallbackKind, kindTransKind              limn.TokenKind
	checkStart                               uint16
	checkLen, checkPhases                    uint8
	hasWSCheck, hasAdjCheck, wordTransFold   bool
	trans, kindTrans                         vmTrans
	wtFirstMask, checkWSMask, checkAdjMask   bitMask
	wordTrans                                []vmWordTrans
}

type numRule struct {
	hdr, prevMask, flags, suffixMask uint8
	trans                            vmTrans
	suffixPat                        uint16
}

type quotedRule struct {
	hdr, prevMask, quoteByte, flags, escFlags uint8
	emit                                      limn.TokenKind
	trans                                     vmTrans
	prefix                                    string
}

type commentRule struct {
	hdr, prevMask, flags uint8
	trans                vmTrans
	open, closeStr       string
	lits                 []string
}

type patRule struct {
	hdr, prevMask uint8
	trans         vmTrans
	patOff        uint16
}

type fastSingleLit struct {
	emit  limn.TokenKind
	trans vmTrans
}

type fastGuard struct {
	mask       bitMask
	chainIdx   uint8
	lineStart  bool
	fallbackEm limn.TokenKind
	fallbackTr vmTrans
}

type compiledMode struct {
	action         [256]uint8
	defaultKind    limn.TokenKind
	defaultStopCnt uint8
	defaultStops   [3]byte
	fastIdentIdx   uint8
	newlineTr      vmTrans
	defaultTr      vmTrans
	fastSingle     []fastSingleLit
	guards         []fastGuard
	chains         [][]uint8
}

type compiledVM struct {
	tables     []wordTable
	strings    []string
	masks      []bitMask
	patCode    string
	ruleRefs   []ruleRef
	lits       []litRule
	words      []wordRule
	wordChecks []vmWordCheck
	nums       []numRule
	quoted     []quotedRule
	comments   []commentRule
	pats       []patRule
	modes      []compiledMode
	embeds     []func() *limn.Grammar
	startMode  uint8
}

func u16le(s string, p int) uint16 { return uint16(s[p]) | uint16(s[p+1])<<8 }

func asciiLower(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + ('a' - 'A')
	}
	return c
}

func sameByte(a, b byte, fold bool) bool {
	if a == b {
		return true
	}
	if !fold {
		return false
	}
	lo := a | 0x20
	return lo == (b|0x20) && lo >= 'a' && lo <= 'z'
}

func wtTag(first, last byte, n int, fold bool) byte {
	if fold {
		first, last = asciiLower(first), asciiLower(last)
	}
	return first ^ (last << 3) ^ byte(n*17)
}

func lookupWordTrans(w string, list []vmWordTrans, fold bool) (vmWordTrans, bool) {
	for i := range list {
		if fold {
			if len(list[i].word) == len(w) && equalFoldASCII(list[i].word, w) {
				return list[i], true
			}
		} else if list[i].word == w {
			return list[i], true
		}
	}
	return vmWordTrans{}, false
}

func isCamelType(w string) bool {
	if w[0] < 'A' || w[0] > 'Z' {
		return false
	}
	for i := 1; i < len(w); i++ {
		if w[i] >= 'a' && w[i] <= 'z' {
			return true
		}
	}
	return false
}

func isWordSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\r' || c == '\n' }

func skipHSpace(src string, pos int) int {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos
}

func equalFoldASCII(a, b string) bool {
	for i := 0; i < len(a); i++ {
		if ca, cb := a[i], b[i]; ca != cb {
			if lo := ca | 0x20; lo != (cb|0x20) || lo < 'a' || lo > 'z' {
				return false
			}
		}
	}
	return true
}

func matchPrefix(src string, pos int, pat string, fold bool) bool {
	if len(src)-pos < len(pat) {
		return false
	}
	s := src[pos : pos+len(pat)]
	if fold {
		return equalFoldASCII(s, pat)
	}
	return s == pat
}

func skipUTF8Char(src string, pos int) int {
	end := pos + 1
	for end < len(src) && src[end]&0xc0 == 0x80 {
		end++
	}
	return end
}
