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
	Groups   []WordGroupSpec
}

// Spec holds precompiled bytecode and pools for a VM-driven language grammar.
type Spec struct {
	Name      string
	Aliases   []string
	StartMode uint8
	Tables    []WordTableSpec
	Strings   []string
	Masks     []string
	Embeds    []func() *limn.Grammar
	PatCode   []byte
	Code      []byte
}

const (
	opLit     uint8 = 0
	opWord    uint8 = 1
	opNumber  uint8 = 2
	opQuoted  uint8 = 3
	opComment uint8 = 4
	opPat     uint8 = 5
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
	patOpScanInlineClose uint8 = 19
	patOpScanLineClose   uint8 = 20
	patOpScanIndentBlock uint8 = 21
	patOpLineContLimit   uint8 = 22
	patOpSetLimit        uint8 = 23
	patOpTableHas        uint8 = 24
	patOpStdNum          uint8 = 25
	patOpSkipToLimit     uint8 = 26
	patOpScanEscape      uint8 = 27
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
	wfBangMacro       uint8 = 1 << 2
	wfHasFallback     uint8 = 1 << 3
	wfHasWordTrans    uint8 = 1 << 4
	wfHasKwdTrans     uint8 = 1 << 5
)

const (
	wcBeforeTable uint8 = 0
	wcOnTableHit  uint8 = 1
	wcOnFallback  uint8 = 2
)

const (
	nfDotLeading uint8 = 1 << 0
)

const (
	qEscNone          uint8 = 0
	qEscBackslashSkip uint8 = 1
	qEscBackslash     uint8 = 2
	qEscDoubled       uint8 = 3

	qfEscMask    uint8 = 3
	qfMultiline  uint8 = 1 << 2
	qfTriple     uint8 = 1 << 3
	qfHasPrefix  uint8 = 1 << 4
	qfPrefixFold uint8 = 1 << 5
	qfColonKey   uint8 = 1 << 6
)

const (
	cfBlock    uint8 = 1 << 0
	cfNested   uint8 = 1 << 1
	cfEmitTodo uint8 = 1 << 2
)

const (
	mfHasLitGuard     uint8 = 1 << 0
	mfHasDefaultKind  uint8 = 1 << 1
	mfHasNewlineTrans uint8 = 1 << 2
	mfHasDefaultTrans uint8 = 1 << 3
	mfHasFastIdent    uint8 = 1 << 4
	mfHasIdentGuard   uint8 = 1 << 5
	mfHasFastQuoted   uint8 = 1 << 6
	mfHasNumTrans     uint8 = 1 << 7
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
	maxEmitTransSlots       = 16
	maxWordChecks           = 3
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
	skipTable int8
	guard     bitMask
	patOff    uint16
}

type vmRule struct {
	op           uint8
	hdr          uint8
	prevMask     bitMask
	trans        vmTrans
	emit         limn.TokenKind
	sub8         uint8
	lits         []string
	nextMask     bitMask
	contMask     bitMask
	tableIdx     int8
	fallbackKind limn.TokenKind
	wordTrans    []vmWordTrans
	kwdTrans     vmTrans
	nChecks      uint8
	checks       [maxWordChecks]vmWordCheck
	quoteByte    byte
	open         string
	closeStr     string
	patOff       uint16
}

type fastIdentInfo struct {
	cont              [256]uint8
	tableIdx          int8
	simple            bool
	bangMacro         bool
	callParen         bool
	nChecks           uint8
	checks            [maxWordChecks]vmWordCheck
	fallbackKind      limn.TokenKind
	wtFirstMask       bitMask
	wordTrans         []vmWordTrans
	nonTableWtMask    bitMask
	nonTableWordTrans []vmWordTrans
	kwdTrans          vmTrans
	trans             vmTrans
}

type fastQuotedInfo struct {
	stop      [256]uint8
	quoteByte byte
	emit      limn.TokenKind
	escMode   uint8
	multiline bool
	colonKey  bool
	trans     vmTrans
}

type fastSingleLit struct {
	emit  limn.TokenKind
	trans vmTrans
}

type fastLitGuard struct {
	mask     bitMask
	chainIdx uint8
	emit     limn.TokenKind
	trans    vmTrans
}

type compiledMode struct {
	action         [256]uint8
	fastSingle     [maxEmitTransSlots]fastSingleLit
	defaultKind    limn.TokenKind
	newlineTr      vmTrans
	defaultTr      vmTrans
	numTrans       vmTrans
	identGuardMask bitMask
	chains         [][]uint8
	litGuards      []fastLitGuard
	guardChain     [256]uint8
	fastIdent      fastIdentInfo
	fastQuoted     [2]fastQuotedInfo
}

type compiledVM struct {
	tables    []limn.WordTable
	strings   []string
	masks     []bitMask
	patCode   []byte
	rules     []vmRule
	modes     []compiledMode
	embeds    []func() *limn.Grammar
	startMode uint8
}

func wtTag(first, last byte, n int) byte {
	return first ^ (last << 3) ^ byte(n*17)
}

func lookupWordTrans(w string, list []vmWordTrans) (vmWordTrans, bool) {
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

func isBangMacroAt(src string, end int) bool {
	if end >= len(src) || src[end] != '!' {
		return false
	}
	if end+1 >= len(src) {
		return true
	}
	switch src[end+1] {
	case '(', '[', '{', ' ', '\t', '\r', '\n':
		return true
	}
	return false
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
