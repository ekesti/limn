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
	o.once.Do(func() {
		o.g = build()
	})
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

// Pool holds group-shared flat string, mask, pattern, and rule bytecode pools.
type Pool struct {
	Strings  []string
	Masks    []string
	PatCode  []byte
	RuleCode []byte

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

// Spec holds precompiled bytecode and pools for a VM-driven language grammar.
type Spec struct {
	Name       string
	Aliases    []string
	StartMode  uint8
	Pool       *Pool
	Tables     []WordTableSpec
	Embeds     []func() *limn.Grammar
	ParentCode []byte
	Code       []byte
}

const (
	opLit            uint8 = 0
	opWord           uint8 = 1
	opNumber         uint8 = 2
	opQuoted         uint8 = 3
	opComment        uint8 = 4
	opPat            uint8 = 5
	opSharedRef      uint8 = 6
	opSharedRefTrans uint8 = 7
)

const (
	patOpRet             uint8 = 0
	patOpLit             uint8 = 1
	patOpLitFold         uint8 = 2
	patOpClass           uint8 = 3
	patOpSpan            uint8 = 4
	patOpAnyUtf8         uint8 = 5
	patOpAssert          uint8 = 6
	patOpChoice          uint8 = 7
	patOpCommit          uint8 = 8
	patOpJump            uint8 = 9
	patOpLook            uint8 = 10
	patOpMark            uint8 = 11
	patOpEmit            uint8 = 12
	patOpEmitTable       uint8 = 13
	patOpEmbed           uint8 = 14
	patOpBalanced        uint8 = 15
	patOpUntil           uint8 = 16
	patOpScanFenceClose  uint8 = 17
	patOpScanDelimClose  uint8 = 18
	patOpScanLineClose   uint8 = 19
	patOpScanIndentBlock uint8 = 20
	patOpSetLimit        uint8 = 21
	patOpStdNum          uint8 = 22
	patOpScanEscape      uint8 = 23
)

const (
	hdrAtLineStart uint8 = 1 << 0
	hdrPrevMask    uint8 = 1 << 1
	hdrPrevInvert  uint8 = 1 << 2
	hdrTrans       uint8 = 1 << 3
)

const (
	lfCaseInsensitive   uint8 = 1 << 0
	lfRequireSpaceAfter uint8 = 1 << 1
	lfHasNextMask       uint8 = 1 << 2
)

const (
	wfRequireTableHit uint8 = 1 << 0
	wfCallParen       uint8 = 1 << 1
	wfHasFallback     uint8 = 1 << 3
	wfHasWordTrans    uint8 = 1 << 4
	wfHasKindTrans    uint8 = 1 << 5
)

const (
	wcBeforeTable uint8 = 0
	wcOnTableHit  uint8 = 1
	wcOnFallback  uint8 = 2
)

const (
	nfDotLeading uint8 = 1 << 0
	nfHasSuffix  uint8 = 1 << 1
)

const (
	qEscNone          uint8 = 0
	qEscBackslashSkip uint8 = 1
	qEscBackslash     uint8 = 2
	qEscDoubled       uint8 = 3

	qfEscMask     uint8 = 3
	qfMultiline   uint8 = 1 << 2
	qfTriple      uint8 = 1 << 3
	qfHasPrefix   uint8 = 1 << 4
	qfPrefixFold  uint8 = 1 << 5
	qfHasEscFlags uint8 = 1 << 6

	escHex2   uint8 = 1 << 0
	escU4     uint8 = 1 << 1
	escU8     uint8 = 1 << 2
	escUBrace uint8 = 1 << 3
	escOct3   uint8 = 1 << 4
)

const (
	cfBlock  uint8 = 1 << 0
	cfNested uint8 = 1 << 1
)

const (
	mfHasLitGuard     uint8 = 1 << 0
	mfHasDefaultKind  uint8 = 1 << 1
	mfHasNewlineTrans uint8 = 1 << 2
	mfHasDefaultTrans uint8 = 1 << 3
	mfHasFastIdent    uint8 = 1 << 4
	mfHasIdentGuard   uint8 = 1 << 5
	mfHasFastQuoted   uint8 = 1 << 6
	mfHasFastNum      uint8 = 1 << 7
)

const (
	trStay         uint8 = 0
	trSet          uint8 = 1
	trPush         uint8 = 2
	trPop          uint8 = 3
	trReset        uint8 = 4
	trPopReconsume uint8 = 5
	trPushRet      uint8 = 6
	trSetReconsume uint8 = 7
)

// Action tags in precompiled 256-byte mode dispatch table.
const (
	actSkipWS         uint8 = 0
	actSkipWSNL       uint8 = 1
	actDefaultRun     uint8 = 2
	actNewline        uint8 = 3
	actIdentSimple    uint8 = 4
	actIdentFast      uint8 = 5
	actIdentGuard     uint8 = 6
	actNumberFast     uint8 = 7
	actPopReconsume   uint8 = 8
	actQuotedFast0    uint8 = 9
	actQuotedFast1    uint8 = 10
	actLitGuard       uint8 = 11
	actEmitSingleBase uint8 = 12
	actEmitTransBase  uint8 = 29
	actDirectBase     uint8 = 45
	actChainBase      uint8 = 160
	maxWordChecks           = 3
	noMask            uint8 = 0xff
	noRule            uint8 = 0xff
	noTable           uint8 = 0xff
)

type bitMask [4]uint64

func makeBitMask(ranges string) bitMask {
	var m bitMask
	for i := 0; i+1 < len(ranges); i += 2 {
		lo, hi := int(ranges[i]), int(ranges[i+1])
		for b := lo; b <= hi; b++ {
			m[b>>6] |= uint64(1) << (uint(b) & 63)
		}
	}
	return m
}

func hasBit(m *bitMask, b byte) bool {
	return (m[b>>6] & (uint64(1) << (b & 63))) != 0
}

type vmTrans struct {
	op      uint8
	mode    uint8
	retMode uint8
}

type vmWordTrans struct {
	word  string
	trans vmTrans
}

type vmWordCheck struct {
	when      uint8
	kind      limn.TokenKind
	consume   bool
	noSpace   bool
	skipTable uint8
	guardMask uint8
	patOff    uint16
}

type ruleRef struct {
	op  uint8
	sub uint8
}

type litRule struct {
	hdr      uint8
	prevMask uint8
	emit     limn.TokenKind
	flags    uint8
	nextMask uint8
	trans    vmTrans
	lits     []string
}

type wordRule struct {
	hdr           uint8
	prevMask      uint8
	flags         uint8
	contMask      uint8
	tableIdx      uint8
	fallbackKind  limn.TokenKind
	kindTransKind limn.TokenKind
	nChecks       uint8
	trans         vmTrans
	kindTrans     vmTrans
	wordTransFold bool
	wtFirstMask   bitMask
	wordTrans     []vmWordTrans
	checks        [maxWordChecks]vmWordCheck
}

type numRule struct {
	hdr        uint8
	prevMask   uint8
	flags      uint8
	suffixMask uint8
	trans      vmTrans
	suffixPat  uint16
}

type quotedRule struct {
	hdr       uint8
	prevMask  uint8
	quoteByte byte
	emit      limn.TokenKind
	flags     uint8
	escFlags  uint8
	stopMask  uint8
	trans     vmTrans
	prefix    string
}

type commentRule struct {
	hdr      uint8
	prevMask uint8
	flags    uint8
	trans    vmTrans
	open     string
	closeStr string
	lits     []string
}

type patRule struct {
	hdr      uint8
	prevMask uint8
	trans    vmTrans
	patOff   uint16
}

type fastSingleLit struct {
	emit  limn.TokenKind
	trans vmTrans
}

type fastLitGuard struct {
	maskIdx  uint8
	chainIdx uint8
	emit     limn.TokenKind
	trans    vmTrans
}

type compiledMode struct {
	action         [256]uint8
	defaultKind    limn.TokenKind
	newlineTr      vmTrans
	defaultTr      vmTrans
	numTrans       vmTrans
	numSuffixMask  uint8
	numSuffixPat   uint16
	fastIdentIdx   uint8
	fastQuotedIdx  [2]uint8
	identGuardMask uint8
	fastSingle     []fastSingleLit
	chains         [][]uint8
	litGuards      []fastLitGuard
	guardChain     []uint8
}

type compiledVM struct {
	tables    []wordTable
	strings   []string
	masks     []bitMask
	patCode   []byte
	ruleRefs  []ruleRef
	lits      []litRule
	words     []wordRule
	nums      []numRule
	quoted    []quotedRule
	comments  []commentRule
	pats      []patRule
	modes     []compiledMode
	embeds    []func() *limn.Grammar
	startMode uint8
}

func asciiLower(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + ('a' - 'A')
	}
	return c
}

func wtTag(first, last byte, n int, fold bool) byte {
	if fold {
		first = asciiLower(first)
		last = asciiLower(last)
	}
	return first ^ (last << 3) ^ byte(n*17)
}

func lookupWordTrans(w string, list []vmWordTrans, fold bool) (vmWordTrans, bool) {
	if fold {
		for i := range list {
			if len(list[i].word) == len(w) && equalFoldASCII(list[i].word, w) {
				return list[i], true
			}
		}
		return vmWordTrans{}, false
	}
	for i := range list {
		if list[i].word == w {
			return list[i], true
		}
	}
	return vmWordTrans{}, false
}

func isWordSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n'
}

func skipHSpace(src string, pos int) int {
	n := len(src)
	for pos < n && src[pos] <= ' ' && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos
}

func equalFoldASCII(a, b string) bool {
	for i := 0; i < len(a); i++ {
		ca, cb := a[i], b[i]
		if ca == cb {
			continue
		}
		lo := ca | 0x20
		if lo == (cb|0x20) && lo >= 'a' && lo <= 'z' {
			continue
		}
		return false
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
	for end < len(src) && (src[end]&0xc0) == 0x80 {
		end++
	}
	return end
}
