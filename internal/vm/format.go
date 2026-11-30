package vm

import (
	"strings"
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
	Name    string
	Aliases []string
	Tables  []WordTableSpec
	Strings []string
	Masks   []string
	Embeds  []func() *limn.Grammar
	PatCode []byte
	Code    []byte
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
	patOpRet           uint8 = 0
	patOpFail          uint8 = 1
	patOpLit           uint8 = 2
	patOpLitFold       uint8 = 3
	patOpClass         uint8 = 4
	patOpNotClass      uint8 = 5
	patOpSpan          uint8 = 6
	patOpSpanNot       uint8 = 7
	patOpAnyUtf8       uint8 = 8
	patOpAssert        uint8 = 9
	patOpChoice        uint8 = 10
	patOpCommit        uint8 = 11
	patOpJump          uint8 = 12
	patOpLook          uint8 = 13
	patOpMark          uint8 = 14
	patOpEmit          uint8 = 15
	patOpEmbed         uint8 = 16
	patOpBalanced      uint8 = 17
	patOpUntil         uint8 = 18
	patOpCapRun        uint8 = 19
	patOpScanCapClose  uint8 = 20
	patOpLineContLimit uint8 = 21
	patOpSetLimit      uint8 = 22
	patOpTableBranch   uint8 = 23
	patOpStdNum        uint8 = 24
	patOpNotInLine     uint8 = 25
	patOpSkipToLimit   uint8 = 26
	patOpScanEscape    uint8 = 27
	patOpEmitTable     uint8 = 28
)

const (
	ccAlpha     uint8 = 1 << 0
	ccDigit     uint8 = 1 << 1
	ccUnder     uint8 = 1 << 2
	ccNonASCII  uint8 = 1 << 3
	ccHyphen    uint8 = 1 << 4
	ccDot       uint8 = 1 << 5
	ccColon     uint8 = 1 << 6
	ccNonSpace  uint8 = 1 << 7
	ccIdentCont uint8 = ccAlpha | ccDigit | ccUnder | ccNonASCII
)

var byteCC = buildByteCC()

func buildByteCC() [256]uint8 {
	var t [256]uint8
	for b := 0; b < 256; b++ {
		var c uint8
		if (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') {
			c |= ccAlpha
		} else if b >= '0' && b <= '9' {
			c |= ccDigit
		} else if b == '_' {
			c |= ccUnder
		} else if b >= 0x80 {
			c |= ccNonASCII
		} else if b == '-' {
			c |= ccHyphen
		} else if b == '.' {
			c |= ccDot
		} else if b == ':' {
			c |= ccColon
		}
		if b != ' ' && b != '\t' && b != '\r' && b != '\n' {
			c |= ccNonSpace
		}
		t[b] = c
	}
	return t
}

const (
	hdrAtLineStart uint8 = 1 << 0
	hdrPrevNot     uint8 = 1 << 1
	hdrBoundary    uint8 = 1 << 2
	hdrTrans       uint8 = 1 << 3
)

const (
	lfCaseInsensitive   uint8 = 1 << 0
	lfRequireSpaceAfter uint8 = 1 << 1
	lfHasNextMask       uint8 = 1 << 2
)

const (
	wfRequireTableHit uint16 = 1 << 0
	wfCallParen       uint16 = 1 << 1
	wfBangMacro       uint16 = 1 << 2
	wfHasExtraStart   uint16 = 1 << 3
	wfHasExtraCont    uint16 = 1 << 4
	wfHasFallback     uint16 = 1 << 5
	wfHasWordTrans    uint16 = 1 << 6
	wfHasPrePat       uint16 = 1 << 7
	wfHasAfterPat     uint16 = 1 << 8
	wfHasKwdCallPat   uint16 = 1 << 9
)

const (
	nfDotLeading           uint8 = 1 << 0
	nfRequireNonIdentAfter uint8 = 1 << 1
)

const (
	qfMultiline uint8 = 1 << 0
	qfRaw       uint8 = 1 << 1
	qfEscapes   uint8 = 1 << 2
	qfTriple    uint8 = 1 << 3
	qfHasPrefix uint8 = 1 << 4
	qfColonKey  uint8 = 1 << 5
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
	trResetIfEmpty uint8 = 5
	trPopReconsume uint8 = 6
	trPushRet      uint8 = 7
	trSetReconsume uint8 = 8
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
)

type bitMask [4]uint64

func makeBitMask(s string) bitMask {
	var m bitMask
	for i := 0; i < len(s); i++ {
		b := s[i]
		m[b>>6] |= uint64(1) << (b & 63)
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

type vmRule struct {
	op               uint8
	hdr              uint8
	prevNot          uint8
	boundaryMask     bitMask
	trans            vmTrans
	emit             limn.TokenKind
	sub8             uint8
	sub16            uint16
	lits             []string
	nextMask         bitMask
	startCC          uint8
	contCC           uint8
	tableIdx         int8
	extraStart       bitMask
	extraCont        bitMask
	fallbackKind     limn.TokenKind
	wordTrans        []vmWordTrans
	kwdTrans         vmTrans
	quoteByte        byte
	open             string
	closeStr         string
	patOff           uint16
	preGuard         bitMask
	afterGuard       bitMask
	afterKind        limn.TokenKind
	kwdCallGuard     bitMask
	prePatOff        uint16
	afterPatOff      uint16
	kwdCallPatOff    uint16
	kwdCallSkipTable int8
}

type fastIdentInfo struct {
	cont              [256]uint8
	tableIdx          int8
	simple            bool
	bangMacro         bool
	callParen         bool
	hasPrePat         bool
	hasAfterPat       bool
	hasKwdCallPat     bool
	preGuard          bitMask
	afterGuard        bitMask
	afterKind         limn.TokenKind
	kwdCallGuard      bitMask
	prePatOff         uint16
	afterPatOff       uint16
	kwdCallPatOff     uint16
	kwdCallSkipTable  int8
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
	multiline bool
	raw       bool
	escapes   bool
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
	guardChain     [256]uint8
	identGuardMask bitMask
	litGuards      []fastLitGuard
	chains         [][]uint8
	defaultKind    limn.TokenKind
	newlineTr      vmTrans
	defaultTr      vmTrans
	numTrans       vmTrans
	fastIdent      fastIdentInfo
	fastQuoted     [2]fastQuotedInfo
	fastSingle     [maxEmitTransSlots]fastSingleLit
}

type compiledVM struct {
	tables  []limn.WordTable
	strings []string
	masks   []bitMask
	patCode []byte
	rules   []vmRule
	modes   []compiledMode
	embeds  []func() *limn.Grammar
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

func skipHSpace(src string, pos int) int {
	n := len(src)
	for pos < n && src[pos] <= ' ' && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	return pos
}

func matchPrefix(src string, pos int, pat string, fold bool) bool {
	if len(src)-pos < len(pat) {
		return false
	}
	s := src[pos : pos+len(pat)]
	if fold {
		return strings.EqualFold(s, pat)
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
