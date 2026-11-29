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
	retMode uint8 // 0xff pushes the current mode
}

type wordTrans struct {
	word  string
	trans modalTrans
}

type ruleKind uint8

const (
	mrLit ruleKind = iota
	mrCommentEol
	mrCommentBlock
	mrQuoted
	mrBalanced
	mrPrefixed
	mrWord
	mrNumber
	mrSpanToEol
)

type modalBodyClass uint8

const (
	bcIdent modalBodyClass = iota
	bcHyphenIdent
	bcCSSDotIdent
	bcASCIIAlpha
	bcASCIIAlnum
	bcPSVar
	bcPSVarIdent
	bcDotIdent
	bcNonSpace
	bcNextRune
	bcBatPercent
)

type modalWordClass uint8

const (
	wcIdent modalWordClass = iota
	wcHyphenIdent
	wcCSSIdent
	wcBareword
	wcTOMLKey
	wcToEol
)

type modalPrevNot uint8

const (
	pnNone modalPrevNot = iota
	pnIdentCont
	pnHyphenIdentCont
)

type modalNumStyle uint8

const (
	nsStandard modalNumStyle = iota
	nsSimpleFloat
	nsTOMLNum
	nsTOMLSignedNum
	nsJSONNum
	nsCSSNum
	nsAsmDollarNum
)

type modalFallback uint8

const (
	fbNone modalFallback = iota
	fbEmit
	fbStrictNumber
	fbStrictNumberOrString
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
	kind               ruleKind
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
	wordClass          modalWordClass
	bodyClass          modalBodyClass
	prevNot            modalPrevNot
	numStyle           modalNumStyle
	fallback           modalFallback
	quoteByte          byte
	closeByte          byte
	atLineStart        bool
	lineStartOrSpace   bool
	requireSpaceOrEOF  bool
	prevBoundary       bool
	caseInsensitive    bool
	emitTodo           bool
	nested             bool
	multiline          bool
	raw                bool
	escapes            bool
	emitEscapes        bool
	doubledQuote       bool
	triple             bool
	toEol              bool
	reqNonEmptyUnclose bool
	lookaheadColonProp bool
	handleQuotes       bool
	hexColorCheck      bool
	requireDelim       bool
	requireTableHit    bool
	trimRight          bool
	suffixColonConsume bool
	callParenNoSpace   bool
	callParenSpaces    bool
	repeatPrefix       bool
	requireSpaceAfter  bool
}

type modalModeSpec struct {
	defaultKind  limn.TokenKind
	skipSpaces   bool
	newlineTrans modalTrans
	defaultTrans modalTrans
	rules        []modalRuleSpec
}

type modalConfig struct {
	name    string
	aliases []string
	tables  []wordTableSpec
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
	rules    []compiledModalRule
}

type compiledModal struct {
	cfg    modalConfig
	tables []limn.WordTable
	modes  []compiledModalMode
}

func makeByteMask(s string) [256]bool {
	var m [256]bool
	for i := 0; i < len(s); i++ {
		m[s[i]] = true
	}
	return m
}

func setAllBytes(m *[256]uint32, bit uint32) {
	for b := 0; b < 256; b++ {
		m[b] |= bit
	}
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

	modes := make([]compiledModalMode, len(cfg.modes))
	for mi, ms := range cfg.modes {
		cm := compiledModalMode{
			spec:  ms,
			rules: make([]compiledModalRule, len(ms.rules)),
		}
		for ri, rs := range ms.rules {
			cr := compiledModalRule{
				spec:         rs,
				boundaryMask: makeByteMask(rs.boundaryBytes),
				delimMask:    makeByteMask(rs.delimBytes),
				stopMask:     makeByteMask(rs.stopBytes),
			}
			for _, u := range rs.units {
				if u == "%" {
					cr.unitSinglePct = true
				}
			}
			bit := uint32(1) << ri
			switch rs.kind {
			case mrLit:
				for _, lit := range rs.lits {
					if lit != "" {
						setLitLead(&cm.dispatch, bit, lit[0], rs.caseInsensitive)
					}
				}
			case mrCommentEol:
				for _, p := range rs.lits {
					if p != "" {
						setLitLead(&cm.dispatch, bit, p[0], rs.caseInsensitive)
					}
				}
			case mrCommentBlock, mrBalanced, mrSpanToEol:
				if rs.open != "" {
					setLitLead(&cm.dispatch, bit, rs.open[0], false)
				}
			case mrQuoted, mrPrefixed:
				cm.dispatch[rs.quoteByte] |= bit
			case mrWord:
				switch rs.wordClass {
				case wcIdent, wcHyphenIdent:
					for b := 0; b < 256; b++ {
						if cursor.IsIdentStart(byte(b)) {
							cm.dispatch[b] |= bit
						}
					}
				case wcCSSIdent:
					for b := 0; b < 256; b++ {
						if cursor.IsIdentStart(byte(b)) || b == '-' {
							cm.dispatch[b] |= bit
						}
					}
				case wcTOMLKey:
					for b := 0; b < 256; b++ {
						if cursor.IsIdentStart(byte(b)) || cursor.IsDigit(byte(b)) {
							cm.dispatch[b] |= bit
						}
					}
				case wcBareword, wcToEol:
					for b := 0; b < 256; b++ {
						if !cr.stopMask[b] {
							cm.dispatch[b] |= bit
						}
					}
				}
			case mrNumber:
				for b := '0'; b <= '9'; b++ {
					cm.dispatch[b] |= bit
				}
				switch rs.numStyle {
				case nsTOMLSignedNum:
					cm.dispatch['+'] |= bit
					cm.dispatch['-'] |= bit
				case nsJSONNum:
					cm.dispatch['-'] |= bit
				case nsCSSNum:
					cm.dispatch['.'] |= bit
				case nsAsmDollarNum:
					cm.dispatch['$'] |= bit
				}
			}
			if len(rs.lits) == 0 && rs.kind == mrLit {
				setAllBytes(&cm.dispatch, bit)
			}
			cm.rules[ri] = cr
		}
		modes[mi] = cm
	}

	cm := &compiledModal{cfg: cfg, tables: tables, modes: modes}
	return limn.NewGrammar(cfg.name, func(src string, e *limn.Emitter) {
		scanModal(src, cm, e)
	}, cfg.aliases...)
}

func isPSVarContByte(c byte) bool {
	return isASCIIAlnum(c) || c == '_' || c == ':'
}

func isHexColorCode(s string) bool {
	switch len(s) {
	case 3, 4, 6, 8:
		for i := 0; i < len(s); i++ {
			if !cursor.IsHexDigit(s[i]) {
				return false
			}
		}
		return true
	}
	return false
}

func scanPrefixedBody(src string, pos int, bc modalBodyClass, closeByte byte) int {
	n := len(src)
	switch bc {
	case bcNextRune:
		if pos+1 < n {
			return nextRuneEnd(src, pos+1)
		}
		return 0
	case bcBatPercent:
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
		if pos+1 < n && cursor.IsIdentStart(src[pos+1]) {
			end := pos + 2
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
			if end < n && src[end] == '%' {
				return end + 1
			}
		}
		return 0
	case bcIdent:
		if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && cursor.IsIdentCont(src[end]) {
			end++
		}
		return matchCloseByte(src, end, closeByte)
	case bcHyphenIdent:
		if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && isHyphenIdentCont(src[end]) {
			end++
		}
		return matchCloseByte(src, end, closeByte)
	case bcCSSDotIdent:
		if pos+1 >= n || (!cursor.IsIdentStart(src[pos+1]) && src[pos+1] != '-') {
			return 0
		}
		end := pos + 2
		for end < n && isHyphenIdentCont(src[end]) {
			end++
		}
		return end
	case bcASCIIAlpha:
		if pos+1 >= n || !isASCIIAlpha(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && isASCIIAlpha(src[end]) {
			end++
		}
		return end
	case bcASCIIAlnum:
		if pos+1 >= n || !isASCIIAlnum(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && isASCIIAlnum(src[end]) {
			end++
		}
		return end
	case bcPSVar:
		if pos+1 >= n || !isPSVarContByte(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && isPSVarContByte(src[end]) {
			end++
		}
		return end
	case bcPSVarIdent:
		if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && isPSVarContByte(src[end]) {
			end++
		}
		return end
	case bcDotIdent:
		if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
			return 0
		}
		end := pos + 2
		for end < n && (cursor.IsIdentCont(src[end]) || src[end] == '.') {
			end++
		}
		return end
	case bcNonSpace:
		if pos+1 >= n || src[pos+1] == ' ' || src[pos+1] == '\t' || src[pos+1] == '\r' || src[pos+1] == '\n' {
			return 0
		}
		end := pos + 2
		for end < n && src[end] != ' ' && src[end] != '\t' && src[end] != '\r' && src[end] != '\n' {
			end++
		}
		return end
	}
	return 0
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
			ret := mode
			if tr.retMode != 0xff {
				ret = tr.retMode
			}
			stack[*sp] = ret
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
		if strings.EqualFold(w, wt.word) {
			return wt.trans, true
		}
	}
	return modalTrans{}, false
}

func scanTOMLNumber(src string, pos int, signed bool) int {
	n := len(src)
	i := pos
	if signed {
		if i+1 >= n || !cursor.IsDigit(src[i+1]) {
			return 0
		}
		i += 2
		for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == 'e' || src[i] == 'E') {
			i++
		}
		return i
	}
	for i < n && (cursor.IsDigit(src[i]) || src[i] == '.' || src[i] == '_' || src[i] == '-' || src[i] == ':' || src[i] == 'T' || src[i] == 'Z' || src[i] == '+' || src[i] == 'x' || src[i] == 'o' || src[i] == 'b' || (src[i] >= 'a' && src[i] <= 'f') || (src[i] >= 'A' && src[i] <= 'F')) {
		i++
	}
	return i
}

func execModalRule(src string, pos int, lineStart bool, cr *compiledModalRule, tables []limn.WordTable, e *limn.Emitter) (int, modalTrans, bool) {
	n := len(src)
	rs := &cr.spec

	if rs.atLineStart && !lineStart {
		return 0, modalTrans{}, false
	}
	if rs.lineStartOrSpace && !lineStart && pos+1 < n && !isWordSpace(src[pos+1]) {
		return 0, modalTrans{}, false
	}
	if rs.prevBoundary && pos > 0 && !cr.boundaryMask[src[pos-1]] {
		return 0, modalTrans{}, false
	}
	switch rs.prevNot {
	case pnIdentCont:
		if pos > 0 && cursor.IsIdentCont(src[pos-1]) {
			return 0, modalTrans{}, false
		}
	case pnHyphenIdentCont:
		if pos > 0 && isHyphenIdentCont(src[pos-1]) {
			return 0, modalTrans{}, false
		}
	}

	switch rs.kind {
	case mrLit:
		for _, lit := range rs.lits {
			if matchPrefix(src, pos, lit, rs.caseInsensitive) {
				end := pos + len(lit)
				if rs.emit != limn.Plain {
					e.Emit(pos, end, rs.emit)
				}
				return end, rs.trans, true
			}
		}
		return 0, modalTrans{}, false

	case mrCommentEol:
		for _, p := range rs.lits {
			if matchPrefix(src, pos, p, rs.caseInsensitive) {
				after := pos + len(p)
				if rs.requireSpaceOrEOF && after < n && !isWordSpace(src[after]) {
					continue
				}
				end := n
				if nl := strings.IndexByte(src[after:], '\n'); nl >= 0 {
					end = after + nl
				}
				if rs.emitTodo {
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
		if rs.nested {
			cur.ScanNestedComment(rs.open, rs.close)
		} else {
			cur.ScanUntil(rs.close)
		}
		if rs.emitTodo {
			cursor.EmitCommentWithTodo(src, pos, cur.Pos, e)
		} else {
			e.Emit(pos, cur.Pos, limn.Comment)
		}
		return cur.Pos, rs.trans, true

	case mrQuoted:
		q := rs.quoteByte
		if rs.toEol {
			end := n
			if nl := strings.IndexByte(src[pos+1:], '\n'); nl >= 0 {
				end = pos + 1 + nl
			}
			if rs.reqNonEmptyUnclose {
				if closeIdx := strings.IndexByte(src[pos+1:end], q); closeIdx >= 0 {
					end = pos + 1 + closeIdx + 1
				} else if pos+1 >= end {
					return 0, modalTrans{}, false
				}
			}
			e.Emit(pos, end, rs.emit)
			return end, rs.trans, true
		}
		if rs.triple {
			if pos+2 >= n || src[pos+1] != q || src[pos+2] != q {
				return 0, modalTrans{}, false
			}
			end := scanStringKind(src, pos, pos+3, src[pos:pos+3], true, true, false, false, rs.emit, e)
			return end, rs.trans, true
		}
		if !rs.emitEscapes && !rs.doubledQuote && !rs.lookaheadColonProp {
			cur := cursor.Cursor{Src: src, Pos: pos}
			cur.ScanQuoted(q, rs.multiline, rs.raw)
			if rs.emit != limn.Plain {
				e.Emit(pos, cur.Pos, rs.emit)
			}
			return cur.Pos, rs.trans, true
		}
		if rs.lookaheadColonProp {
			cur := cursor.Cursor{Src: src, Pos: pos}
			cur.ScanQuoted(q, rs.multiline, rs.raw)
			k := cur.Pos
			for k < n && (src[k] == ' ' || src[k] == '\t') {
				k++
			}
			kind := rs.emit
			if k < n && src[k] == ':' {
				kind = limn.Property
			}
			end := scanStringKind(src, pos, pos+1, src[pos:pos+1], rs.multiline, rs.raw, rs.escapes, rs.doubledQuote, kind, e)
			return end, rs.trans, true
		}
		end := scanStringKind(src, pos, pos+1, src[pos:pos+1], rs.multiline, rs.raw, rs.escapes, rs.doubledQuote, rs.emit, e)
		return end, rs.trans, true

	case mrBalanced:
		if !strings.HasPrefix(src[pos:], rs.open) {
			return 0, modalTrans{}, false
		}
		cur := cursor.Cursor{Src: src, Pos: pos + len(rs.open)}
		cur.ScanBalanced(rs.open[len(rs.open)-1], rs.closeByte, rs.handleQuotes)
		if rs.emit != limn.Plain {
			e.Emit(pos, cur.Pos, rs.emit)
		}
		return cur.Pos, rs.trans, true

	case mrPrefixed:
		end := scanPrefixedBody(src, pos, rs.bodyClass, rs.closeByte)
		if end == 0 {
			return 0, modalTrans{}, false
		}
		if rs.suffixColonConsume && end < n && src[end] == ':' {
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
		} else if rs.hexColorCheck && isHexColorCode(body) {
			kind = limn.Number
		}
		if kind != limn.Plain {
			e.Emit(pos, end, kind)
		}
		return end, tr, true

	case mrWord:
		end := pos
		valEnd := pos
		switch rs.wordClass {
		case wcIdent:
			end = pos + 1
			for end < n && cursor.IsIdentCont(src[end]) {
				end++
			}
			valEnd = end
		case wcHyphenIdent, wcCSSIdent:
			end = pos + 1
			for end < n && isHyphenIdentCont(src[end]) {
				end++
			}
			valEnd = end
		case wcTOMLKey:
			end = pos + 1
			for end < n && (cursor.IsIdentCont(src[end]) || src[end] == '-') {
				end++
			}
			valEnd = end
		case wcBareword:
			for end < n && !cr.stopMask[src[end]] {
				end++
			}
			if end == pos {
				return 0, modalTrans{}, false
			}
			valEnd = end
		case wcToEol:
			foundDelim := false
			for end < n && src[end] != '\n' {
				if rs.requireDelim && cr.delimMask[src[end]] {
					foundDelim = true
					break
				}
				end++
			}
			if rs.requireDelim && (!foundDelim || end == pos) {
				return 0, modalTrans{}, false
			}
			valEnd = end
			if rs.trimRight {
				for valEnd > pos && (src[valEnd-1] == ' ' || src[valEnd-1] == '\t' || src[valEnd-1] == '\r') {
					valEnd--
				}
				if valEnd == pos {
					return 0, modalTrans{}, false
				}
			}
		}

		if rs.suffixColonConsume && end < n && src[end] == ':' {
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
				if rs.delimBytes != "" {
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
			if rs.requireTableHit {
				return 0, modalTrans{}, false
			}
		}

		if rs.callParenNoSpace && end < n && src[end] == '(' {
			e.Emit(pos, valEnd, limn.Func)
			return end, tr, true
		}
		if rs.callParenSpaces && cursor.HasCallParen(src, end) {
			e.Emit(pos, valEnd, limn.Func)
			return end, tr, true
		}

		switch rs.fallback {
		case fbEmit:
			if rs.fallbackKind != limn.Plain {
				e.Emit(pos, valEnd, rs.fallbackKind)
			}
		case fbStrictNumber:
			if looksLikeNumber(w) {
				e.Emit(pos, valEnd, limn.Number)
			}
		case fbStrictNumberOrString:
			if looksLikeNumber(w) {
				e.Emit(pos, valEnd, limn.Number)
			} else {
				e.Emit(pos, end, limn.String)
			}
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
			end = scanTOMLNumber(src, pos, false)
		case nsTOMLSignedNum:
			end = scanTOMLNumber(src, pos, true)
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
			if end > pos+1 || cursor.IsDigit(src[pos]) {
				e.Emit(pos, end, limn.Number)
			} else {
				e.Emit(pos, end, limn.Operator)
			}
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
		if rs.repeatPrefix && len(rs.open) == 1 {
			for j < n && src[j] == rs.open[0] {
				j++
			}
		}
		if rs.requireSpaceAfter && (j >= n || (src[j] != ' ' && src[j] != '\t')) {
			return 0, modalTrans{}, false
		}
		end := j
		for end < n && src[end] != '\n' && !cr.stopMask[src[end]] {
			end++
		}
		if rs.trimRight {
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
			if next, tr, ok := execModalRule(src, i, lineStart, &m.rules[rIdx], cm.tables, e); ok {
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
