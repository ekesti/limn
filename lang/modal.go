package lang

import (
	"math/bits"
	"strings"
	"unicode/utf8"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

type transOp uint8

const (
	trStay transOp = iota
	trSet
	trPush
	trPop
	trReset
	trResetIfEmpty
	trPopReconsume
)

type modalTrans struct {
	op      transOp
	mode    uint8
	retMode uint8
}

var trPopRe = modalTrans{op: trPopReconsume}

func trSetMode(m uint8) modalTrans      { return modalTrans{op: trSet, mode: m} }
func trPushMode(m uint8) modalTrans     { return modalTrans{op: trPush, mode: m, retMode: 0xff} }
func trPushRet(m, ret uint8) modalTrans { return modalTrans{op: trPush, mode: m, retMode: ret} }
func trPopMode(m uint8) modalTrans      { return modalTrans{op: trPop, mode: m} }
func trResetMode(m uint8) modalTrans    { return modalTrans{op: trReset, mode: m} }
func trResetEmpty(m uint8) modalTrans   { return modalTrans{op: trResetIfEmpty, mode: m} }

type wordTrans struct {
	word  string
	trans modalTrans
}

type modalRuleKind uint8

const (
	mrLit modalRuleKind = iota
	mrCommentEol
	mrCommentBlock
	mrQuoted
	mrBalanced
	mrPrefixed
	mrWord
	mrNumber
	mrSpanToEol
)

type modalNumStyle uint8

const (
	nsStandard modalNumStyle = iota
	nsSimpleFloat
	nsTOMLNum
	nsJSONNum
	nsCSSNum
	nsAsmDollarNum
)

const (
	mcAlpha      uint8 = 1 << 0
	mcDigit      uint8 = 1 << 1
	mcUnder      uint8 = 1 << 2
	mcNonASCII   uint8 = 1 << 3
	mcHyphen     uint8 = 1 << 4
	mcDot        uint8 = 1 << 5
	mcColon      uint8 = 1 << 6
	mcNonSpace   uint8 = 1 << 7
	mcIdentStart uint8 = mcAlpha | mcUnder | mcNonASCII
	mcIdentCont  uint8 = mcAlpha | mcDigit | mcUnder | mcNonASCII
)

var modalByteCC = buildModalByteCC()

func buildModalByteCC() [256]uint8 {
	var t [256]uint8
	for b := 0; b < 256; b++ {
		var c uint8
		if (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') {
			c |= mcAlpha
		} else if b >= '0' && b <= '9' {
			c |= mcDigit
		} else if b == '_' {
			c |= mcUnder
		} else if b >= 0x80 {
			c |= mcNonASCII
		} else if b == '-' {
			c |= mcHyphen
		} else if b == '.' {
			c |= mcDot
		} else if b == ':' {
			c |= mcColon
		}
		if b != ' ' && b != '\t' && b != '\r' && b != '\n' {
			c |= mcNonSpace
		}
		t[b] = c
	}
	return t
}

const (
	rfAtLineStart uint32 = 1 << iota
	rfLineStartOrSpace
	rfRequireSpaceOrEOF
	rfCaseInsensitive
	rfEmitTodo
	rfNested
	rfMultiline
	rfRaw
	rfEscapes
	rfDoubledQuote
	rfTriple
	rfToEol
	rfReqNonEmptyUnclose
	rfLookaheadColonProp
	rfHexColorCheck
	rfRequireDelim
	rfRequireTableHit
	rfTrimRight
	rfCallParenNoSpace
	rfCallParenSpaces
	rfRepeatPrefix
	rfRequireSpaceAfter
	rfNextRune
	rfBatPercent
	rfBareword
	rfSigned
	rfStrictNum
)

type wordGroupSpec struct {
	kind  limn.TokenKind
	words string
}

type wordTableSpec struct {
	foldCase bool
	groups   []wordGroupSpec
}

type modalRuleSpec struct {
	kind               modalRuleKind
	lits               []string
	open               string
	close              string
	delimBytes         string
	boundaryBytes      string
	stopBytes          string
	units              []string
	emit               limn.TokenKind
	fallbackKind       limn.TokenKind
	lookaheadColonKind limn.TokenKind
	suffixColonKind    limn.TokenKind
	trans              modalTrans
	suffixColonTrans   modalTrans
	wordTrans          []wordTrans
	tableIdx           int8
	numStyle           modalNumStyle
	quoteByte          byte
	closeByte          byte
	startCC            uint8
	contCC             uint8
	prevNot            uint8
	flags              uint32
}

type modalModeSpec struct {
	defaultKind  limn.TokenKind
	skipSpaces   bool
	newlineTrans modalTrans
	defaultTrans modalTrans
	rules        []uint8
}

type modalConfig struct {
	name    string
	aliases []string
	tables  []wordTableSpec
	rules   []modalRuleSpec
	modes   []modalModeSpec
}

type compiledModalRule struct {
	spec          modalRuleSpec
	boundaryMask  [256]bool
	delimMask     [256]bool
	stopMask      [256]bool
	unitSinglePct bool
}

type compiledModalMode struct {
	spec     modalModeSpec
	dispatch [256]uint32
	ruleIdx  [32]uint8
}

type compiledModal struct {
	cfg    modalConfig
	tables []limn.WordTable
	rules  []compiledModalRule
	modes  []compiledModalMode
}

func makeByteMask(s string) [256]bool {
	var m [256]bool
	for i := 0; i < len(s); i++ {
		m[s[i]] = true
	}
	return m
}

func setLitLead(m *[256]uint32, bit uint32, first byte, fold bool) {
	if fold && ((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z')) {
		m[first|32] |= bit
		m[first&^32] |= bit
		return
	}
	m[first] |= bit
}

func buildModalGrammar(cfg modalConfig) *limn.Grammar {
	tables := make([]limn.WordTable, len(cfg.tables))
	for ti, ts := range cfg.tables {
		groups := make([]limn.WordGroup, len(ts.groups))
		for gi, g := range ts.groups {
			groups[gi] = limn.WordGroup{Kind: g.kind, Words: g.words}
		}
		tables[ti] = limn.NewWordTable(ts.foldCase, groups...)
	}

	rules := make([]compiledModalRule, len(cfg.rules))
	for ri, rs := range cfg.rules {
		rules[ri] = compiledModalRule{
			spec:          rs,
			boundaryMask:  makeByteMask(rs.boundaryBytes),
			delimMask:     makeByteMask(rs.delimBytes),
			stopMask:      makeByteMask(rs.stopBytes),
			unitSinglePct: len(rs.units) == 1 && rs.units[0] == "%",
		}
	}

	modes := make([]compiledModalMode, len(cfg.modes))
	for mi, ms := range cfg.modes {
		m := &modes[mi]
		m.spec = ms
		for ri, poolIdx := range ms.rules {
			m.ruleIdx[ri] = poolIdx
			cr := &rules[poolIdx]
			rs := &cr.spec
			bit := uint32(1) << uint(ri)

			switch rs.kind {
			case mrLit, mrCommentEol:
				fold := (rs.flags & rfCaseInsensitive) != 0
				for _, lit := range rs.lits {
					if len(lit) > 0 {
						setLitLead(&m.dispatch, bit, lit[0], fold)
					}
				}
			case mrCommentBlock, mrBalanced, mrSpanToEol:
				if len(rs.open) > 0 {
					m.dispatch[rs.open[0]] |= bit
				}
			case mrQuoted, mrPrefixed:
				m.dispatch[rs.quoteByte] |= bit
			case mrWord:
				if (rs.flags & (rfBareword | rfToEol)) != 0 {
					for b := 0; b < 256; b++ {
						if !cr.stopMask[b] {
							m.dispatch[b] |= bit
						}
					}
				} else {
					for b := 0; b < 256; b++ {
						if (modalByteCC[b] & rs.startCC) != 0 {
							m.dispatch[b] |= bit
						}
					}
				}
			case mrNumber:
				for b := byte('0'); b <= '9'; b++ {
					m.dispatch[b] |= bit
				}
				switch rs.numStyle {
				case nsTOMLNum:
					if (rs.flags & rfSigned) != 0 {
						m.dispatch['+'] |= bit
						m.dispatch['-'] |= bit
					}
				case nsJSONNum:
					m.dispatch['-'] |= bit
				case nsCSSNum:
					m.dispatch['.'] |= bit
				case nsAsmDollarNum:
					m.dispatch['$'] |= bit
				}
			}
		}
	}

	cm := &compiledModal{cfg: cfg, tables: tables, rules: rules, modes: modes}
	return limn.NewGrammar(cfg.name, func(src string, e *limn.Emitter) {
		scanModal(src, cm, e)
	}, cfg.aliases...)
}

func isHexColorCode(s string) bool {
	if len(s) != 3 && len(s) != 4 && len(s) != 6 && len(s) != 8 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if !cursor.IsHexDigit(s[i]) {
			return false
		}
	}
	return true
}

func scanPrefixedBody(src string, pos int, startCC, contCC uint8, closeByte byte, flags uint32) int {
	n := len(src)
	if (flags & rfNextRune) != 0 {
		if pos+1 < n {
			return nextRuneEnd(src, pos+1)
		}
		return 0
	}
	if (flags & rfBatPercent) != 0 {
		if pos+2 < n && src[pos+1] == '%' && isASCIIAlpha(src[pos+2]) {
			return pos + 3
		}
		if pos+2 < n && src[pos+1] == '~' && isASCIIAlnum(src[pos+2]) {
			end := pos + 3
			for end < n && isASCIIAlnum(src[end]) {
				end++
			}
			return end
		}
		if pos+1 < n && (cursor.IsDigit(src[pos+1]) || src[pos+1] == '*') {
			return pos + 2
		}
		if pos+1 < n && (modalByteCC[src[pos+1]]&mcIdentStart) != 0 {
			end := pos + 2
			for end < n && (modalByteCC[src[end]]&mcIdentCont) != 0 {
				end++
			}
			if end < n && src[end] == '%' {
				return end + 1
			}
		}
		return 0
	}
	if pos+1 >= n || (modalByteCC[src[pos+1]]&startCC) == 0 {
		return 0
	}
	end := pos + 2
	for end < n && (modalByteCC[src[end]]&contCC) != 0 {
		end++
	}
	return matchCloseByte(src, end, closeByte)
}

func matchCloseByte(src string, end int, closeByte byte) int {
	if closeByte == 0 {
		return end
	}
	if end < len(src) && src[end] == closeByte {
		return end + 1
	}
	return 0
}

func isWordSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\r' || c == '\n'
}

func matchPrefix(src string, pos int, pat string, fold bool) bool {
	if len(src)-pos < len(pat) {
		return false
	}
	if !fold {
		return src[pos:pos+len(pat)] == pat
	}
	return strings.EqualFold(src[pos:pos+len(pat)], pat)
}

func applyModalTrans(mode uint8, stack *[32]uint8, sp *int, tr modalTrans) uint8 {
	switch tr.op {
	case trSet:
		return tr.mode
	case trPush:
		if *sp < len(stack) {
			if tr.retMode == 0xff {
				stack[*sp] = mode
			} else {
				stack[*sp] = tr.retMode
			}
			*sp++
		}
		return tr.mode
	case trPop:
		if *sp > 0 {
			*sp--
			return stack[*sp]
		}
		return tr.mode
	case trReset:
		*sp = 0
		return tr.mode
	case trResetIfEmpty:
		if *sp == 0 {
			return tr.mode
		}
		return mode
	default:
		return mode
	}
}

func lookupWordTrans(w string, list []wordTrans) (modalTrans, bool) {
	for _, wt := range list {
		if wt.word == w {
			return wt.trans, true
		}
	}
	return modalTrans{}, false
}

func scanTOMLNumber(src string, pos int, signed bool) int {
	n := len(src)
	i := pos
	if signed && i < n && (src[i] == '+' || src[i] == '-') {
		if i+1 >= n || !cursor.IsDigit(src[i+1]) {
			return 0
		}
		i++
	}
	for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == 'e' || src[i] == 'E') {
		i++
	}
	// Matches TOML date/time literals and hex/oct/bin bases as well as exponent signs.
	for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == '-' || src[i] == ':' || src[i] == 'T' || src[i] == 'Z' || src[i] == '+' || src[i] == 'x' || src[i] == 'o' || src[i] == 'b' || (src[i] >= 'a' && src[i] <= 'f') || (src[i] >= 'A' && src[i] <= 'F')) {
		i++
	}
	return i
}

func execModalRule(src string, pos int, lineStart bool, cr *compiledModalRule, tables []limn.WordTable, e *limn.Emitter) (int, modalTrans, bool) {
	rs := &cr.spec
	n := len(src)

	if (rs.flags&rfAtLineStart) != 0 && !lineStart {
		return 0, modalTrans{}, false
	}
	if (rs.flags&rfLineStartOrSpace) != 0 && !lineStart && !isWordSpace(src[pos-1]) {
		return 0, modalTrans{}, false
	}
	if rs.prevNot != 0 && pos > 0 && (modalByteCC[src[pos-1]]&rs.prevNot) != 0 {
		return 0, modalTrans{}, false
	}
	if len(rs.boundaryBytes) > 0 && pos > 0 && !cr.boundaryMask[src[pos-1]] {
		return 0, modalTrans{}, false
	}

	switch rs.kind {
	case mrLit:
		fold := (rs.flags & rfCaseInsensitive) != 0
		for _, lit := range rs.lits {
			if matchPrefix(src, pos, lit, fold) {
				end := pos + len(lit)
				if (rs.flags&rfRequireSpaceAfter) != 0 && end < n && !isWordSpace(src[end]) {
					continue
				}
				if rs.emit != limn.Plain {
					e.Emit(pos, end, rs.emit)
				}
				return end, rs.trans, true
			}
		}
		return 0, modalTrans{}, false

	case mrCommentEol:
		fold := (rs.flags & rfCaseInsensitive) != 0
		for _, lit := range rs.lits {
			if matchPrefix(src, pos, lit, fold) {
				after := pos + len(lit)
				if (rs.flags&rfRequireSpaceOrEOF) != 0 && after < n && !isWordSpace(src[after]) {
					continue
				}
				end := n
				if nl := strings.IndexByte(src[after:], '\n'); nl >= 0 {
					end = after + nl
				}
				if (rs.flags & rfEmitTodo) != 0 {
					cursor.EmitCommentWithTodo(src, pos, end, e)
				} else {
					e.Emit(pos, end, limn.Comment)
				}
				return end, rs.trans, true
			}
		}
		return 0, modalTrans{}, false

	case mrCommentBlock:
		if !strings.HasPrefix(src[pos:], rs.open) {
			return 0, modalTrans{}, false
		}
		cur := cursor.Cursor{Src: src, Pos: pos + len(rs.open)}
		if (rs.flags & rfNested) != 0 {
			cur.ScanNestedComment(rs.open, rs.close)
		} else {
			cur.ScanUntil(rs.close)
		}
		if (rs.flags & rfEmitTodo) != 0 {
			cursor.EmitCommentWithTodo(src, pos, cur.Pos, e)
		} else {
			e.Emit(pos, cur.Pos, limn.Comment)
		}
		return cur.Pos, rs.trans, true

	case mrQuoted:
		q := rs.quoteByte
		if (rs.flags & rfToEol) != 0 {
			end := n
			if nl := strings.IndexByte(src[pos+1:], '\n'); nl >= 0 {
				end = pos + 1 + nl
			}
			if (rs.flags & rfReqNonEmptyUnclose) != 0 {
				if idx := strings.IndexByte(src[pos+1:end], q); idx >= 0 {
					end = pos + 1 + idx + 1
				} else if pos+1 >= end {
					return 0, modalTrans{}, false
				}
			}
			e.Emit(pos, end, rs.emit)
			return end, rs.trans, true
		}
		multiline := (rs.flags & rfMultiline) != 0
		raw := (rs.flags & rfRaw) != 0
		escapes := (rs.flags & rfEscapes) != 0
		doubled := (rs.flags & rfDoubledQuote) != 0
		if (rs.flags & rfTriple) != 0 {
			if pos+2 >= n || src[pos+1] != q || src[pos+2] != q {
				return 0, modalTrans{}, false
			}
			end := scanStringKind(src, pos, pos+3, src[pos:pos+3], true, true, false, false, rs.emit, e)
			return end, rs.trans, true
		}
		if (rs.flags & (rfEscapes | rfDoubledQuote | rfLookaheadColonProp)) == 0 {
			cur := cursor.Cursor{Src: src, Pos: pos}
			cur.ScanQuoted(q, multiline, raw)
			if rs.emit != limn.Plain {
				e.Emit(pos, cur.Pos, rs.emit)
			}
			return cur.Pos, rs.trans, true
		}
		kind := rs.emit
		if (rs.flags & rfLookaheadColonProp) != 0 {
			cur := cursor.Cursor{Src: src, Pos: pos}
			cur.ScanQuoted(q, multiline, raw)
			k := cur.Pos
			for k < n && (src[k] == ' ' || src[k] == '\t') {
				k++
			}
			if k < n && src[k] == ':' {
				kind = limn.Property
			}
		}
		end := scanStringKind(src, pos, pos+1, src[pos:pos+1], multiline, raw, escapes, doubled, kind, e)
		return end, rs.trans, true

	case mrBalanced:
		if !strings.HasPrefix(src[pos:], rs.open) {
			return 0, modalTrans{}, false
		}
		cur := cursor.Cursor{Src: src, Pos: pos + len(rs.open)}
		cur.ScanBalanced(rs.open[len(rs.open)-1], rs.closeByte, false)
		if rs.emit != limn.Plain {
			e.Emit(pos, cur.Pos, rs.emit)
		}
		return cur.Pos, rs.trans, true

	case mrPrefixed:
		end := scanPrefixedBody(src, pos, rs.startCC, rs.contCC, rs.closeByte, rs.flags)
		if end == 0 {
			return 0, modalTrans{}, false
		}
		if rs.suffixColonKind != limn.Plain && end < n && src[end] == ':' {
			e.Emit(pos, end+1, rs.suffixColonKind)
			return end + 1, rs.suffixColonTrans, true
		}
		body := src[pos+1 : end]
		tr := rs.trans
		kind := rs.emit
		if rs.tableIdx >= 0 {
			if k := tables[rs.tableIdx].Lookup(body); k != limn.Plain {
				kind = k
				if wt, ok := lookupWordTrans(body, rs.wordTrans); ok {
					tr = wt
				}
			}
		} else if (rs.flags&rfHexColorCheck) != 0 && isHexColorCode(body) {
			kind = limn.Number
		}
		if kind != limn.Plain {
			e.Emit(pos, end, kind)
		}
		return end, tr, true

	case mrWord:
		end := pos
		var valEnd int
		if (rs.flags & rfBareword) != 0 {
			for end < n && !cr.stopMask[src[end]] {
				end++
			}
			if end == pos {
				return 0, modalTrans{}, false
			}
			valEnd = end
		} else if (rs.flags & rfToEol) != 0 {
			reqDelim := (rs.flags & rfRequireDelim) != 0
			foundDelim := false
			for end < n && src[end] != '\n' {
				if reqDelim && cr.delimMask[src[end]] {
					foundDelim = true
					break
				}
				end++
			}
			if reqDelim && (!foundDelim || end == pos) {
				return 0, modalTrans{}, false
			}
			valEnd = end
			if (rs.flags & rfTrimRight) != 0 {
				for valEnd > pos && (src[valEnd-1] == ' ' || src[valEnd-1] == '\t' || src[valEnd-1] == '\r') {
					valEnd--
				}
				if valEnd == pos {
					return 0, modalTrans{}, false
				}
			}
		} else {
			end++
			for end < n && (modalByteCC[src[end]]&rs.contCC) != 0 {
				end++
			}
			valEnd = end
		}

		if rs.suffixColonKind != limn.Plain && end < n && src[end] == ':' {
			e.Emit(pos, end+1, rs.suffixColonKind)
			return end + 1, rs.suffixColonTrans, true
		}
		if rs.lookaheadColonKind != limn.Plain {
			k := end
			for k < n && (src[k] == ' ' || src[k] == '\t') {
				k++
			}
			if k < n && src[k] == ':' && (k+1 >= n || src[k+1] != ':') {
				e.Emit(pos, valEnd, rs.lookaheadColonKind)
				return end, rs.trans, true
			}
		}

		w := src[pos:valEnd]
		tr := rs.trans
		if rs.tableIdx >= 0 {
			if k := tables[rs.tableIdx].Lookup(w); k != limn.Plain {
				matched := true
				if len(rs.delimBytes) > 0 {
					p := end
					for p < n && (src[p] == ' ' || src[p] == '\t') {
						p++
					}
					matched = p == n || cr.delimMask[src[p]]
				}
				if matched {
					e.Emit(pos, valEnd, k)
					if wt, ok := lookupWordTrans(w, rs.wordTrans); ok {
						tr = wt
					}
					return end, tr, true
				}
			}
			if (rs.flags & rfRequireTableHit) != 0 {
				return 0, modalTrans{}, false
			}
		}

		if (rs.flags&rfCallParenNoSpace) != 0 && end < n && src[end] == '(' {
			e.Emit(pos, valEnd, limn.Func)
			return end, tr, true
		}
		if (rs.flags&rfCallParenSpaces) != 0 && cursor.HasCallParen(src, end) {
			e.Emit(pos, valEnd, limn.Func)
			return end, tr, true
		}

		if (rs.flags & rfStrictNum) != 0 {
			if looksLikeNumber(w) {
				e.Emit(pos, valEnd, limn.Number)
			} else if rs.fallbackKind != limn.Plain {
				e.Emit(pos, end, rs.fallbackKind)
			}
		} else if rs.fallbackKind != limn.Plain {
			e.Emit(pos, valEnd, rs.fallbackKind)
		}
		return end, tr, true

	case mrNumber:
		end := pos
		switch rs.numStyle {
		case nsStandard:
			end = cursor.ScanNumber(src, pos)
			if len(rs.units) > 0 {
				if cr.unitSinglePct && end < n && src[end] == '%' {
					end++
				} else {
					for _, u := range rs.units {
						if strings.HasPrefix(src[end:], u) && (end+len(u) >= n || !isHyphenIdentCont(src[end+len(u)])) {
							end += len(u)
							break
						}
					}
				}
			}
		case nsSimpleFloat:
			end = scanTexDigits(src, pos)
		case nsTOMLNum:
			end = scanTOMLNumber(src, pos, (rs.flags&rfSigned) != 0)
			if end == 0 {
				return 0, modalTrans{}, false
			}
		case nsJSONNum:
			if src[end] == '-' {
				end++
			}
			for end < n && isHexOrNumByte(src[end]) {
				end++
			}
			kind := limn.Operator
			if end > pos+1 || cursor.IsDigit(src[pos]) {
				kind = limn.Number
			}
			e.Emit(pos, end, kind)
			return end, rs.trans, true
		case nsCSSNum:
			if src[end] == '.' {
				if end+1 >= n || !cursor.IsDigit(src[end+1]) {
					return 0, modalTrans{}, false
				}
				end++
			}
			for end < n && (cursor.IsDigit(src[end]) || src[end] == '.') {
				end++
			}
			for end < n && ((src[end] >= 'a' && src[end] <= 'z') || src[end] == '%') {
				end++
			}
		case nsAsmDollarNum:
			if pos+1 < n && cursor.IsDigit(src[pos+1]) {
				end = cursor.ScanNumber(src, pos+1)
			} else if pos+1 < n && cursor.IsHexDigit(src[pos+1]) {
				end = pos + 2
				for end < n && cursor.IsHexDigit(src[end]) {
					end++
				}
			} else {
				return 0, modalTrans{}, false
			}
		}
		e.Emit(pos, end, limn.Number)
		return end, rs.trans, true

	case mrSpanToEol:
		if !strings.HasPrefix(src[pos:], rs.open) {
			return 0, modalTrans{}, false
		}
		j := pos + len(rs.open)
		if (rs.flags&rfRepeatPrefix) != 0 && len(rs.open) == 1 {
			b := rs.open[0]
			for j < n && src[j] == b {
				j++
			}
		}
		if (rs.flags&rfRequireSpaceAfter) != 0 && (j >= n || (src[j] != ' ' && src[j] != '\t')) {
			return 0, modalTrans{}, false
		}
		end := j
		for end < n && src[end] != '\n' && !cr.stopMask[src[end]] {
			end++
		}
		if (rs.flags & rfTrimRight) != 0 {
			for end > pos && (src[end-1] == ' ' || src[end-1] == '\t') {
				end--
			}
		}
		e.Emit(pos, end, rs.emit)
		return end, rs.trans, true
	}

	return 0, modalTrans{}, false
}

func scanModal(src string, cm *compiledModal, e *limn.Emitter) {
	n := len(src)
	if n == 0 {
		return
	}
	var stack [32]uint8
	sp := 0
	var mode uint8
	i := 0
	lineStart := true

	for i < n && !e.Stopped() {
		ch := src[i]
		m := &cm.modes[mode]
		mask := m.dispatch[ch]
		matched := false
		for mask != 0 {
			rIdx := bits.TrailingZeros32(mask)
			mask &= mask - 1
			if next, tr, ok := execModalRule(src, i, lineStart, &cm.rules[m.ruleIdx[rIdx]], cm.tables, e); ok {
				lineStart = next > i && src[next-1] == '\n'
				mode = applyModalTrans(mode, &stack, &sp, tr)
				i = next
				matched = true
				break
			}
		}
		if matched {
			continue
		}
		if m.spec.defaultTrans.op == trPopReconsume && sp > 0 {
			sp--
			mode = stack[sp]
			continue
		}
		if ch == '\n' {
			i++
			lineStart = true
			mode = applyModalTrans(mode, &stack, &sp, m.spec.newlineTrans)
			continue
		}
		if m.spec.skipSpaces && (ch == ' ' || ch == '\t' || ch == '\r') {
			i++
			continue
		}
		if m.spec.defaultKind != limn.Plain {
			e.Emit(i, i+1, m.spec.defaultKind)
		}
		i++
		lineStart = false
	}
}

func isASCIIAlpha(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

func isASCIIAlnum(c byte) bool {
	return isASCIIAlpha(c) || cursor.IsDigit(c)
}

func isHyphenIdentCont(c byte) bool {
	return cursor.IsIdentCont(c) || c == '-'
}

func isHexOrNumByte(c byte) bool {
	return cursor.IsHexDigit(c) || c == '.' || c == 'x' || c == 'X' || c == '+' || c == '-' || c == '_'
}

func nextRuneEnd(src string, pos int) int {
	if pos >= len(src) {
		return len(src)
	}
	if src[pos] < 0x80 {
		return pos + 1
	}
	_, sz := utf8.DecodeRuneInString(src[pos:])
	return pos + sz
}

func scanTexDigits(src string, pos int) int {
	n := len(src)
	i := pos
	for i < n && cursor.IsDigit(src[i]) {
		i++
	}
	if i+1 < n && src[i] == '.' && cursor.IsDigit(src[i+1]) {
		i++
		for i < n && cursor.IsDigit(src[i]) {
			i++
		}
	}
	return i
}
