package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

type onceGrammar struct {
	once sync.Once
	g    *limn.Grammar
}

func (o *onceGrammar) get(build func() *limn.Grammar) *limn.Grammar {
	o.once.Do(func() {
		o.g = build()
	})
	return o.g
}

type interpolationKind uint8

const (
	interpNone interpolationKind = iota
	interpDollarBrace
	interpHashBrace
	interpBackslashParen
)

type stringInterpolation struct {
	kind   interpolationKind
	quotes string
}

type prefixIdentSpec struct {
	prefixes  string
	contExtra string
}

type customHook struct {
	leadBytes string
	scan      func(src string, pos int, lineStart bool, e *limn.Emitter) int
}

type codeConfig struct {
	name                string
	aliases             []string
	keywords            string
	types               string
	constants           string
	typeAfterKeywords   string
	caseInsensitive     bool
	lineComments        []string
	blockComment        [2]string
	nestedBlockComments bool
	quotes              string
	multilineQuotes     string
	rawQuotes           string
	tripleQuotes        bool
	stringEscapes       bool
	interpolation       stringInterpolation
	typeAfterArrow      bool
	bangMacros          bool
	identStartExtra     string
	identContExtra      string
	prefixIdent         prefixIdentSpec
}

func buildWordTable(keywords, types, constants string, caseInsensitive bool) limn.WordTable {
	groups := make([]limn.WordGroup, 0, 3)
	if keywords != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Keyword, Words: keywords})
	}
	if types != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Type, Words: types})
	}
	if constants != "" {
		groups = append(groups, limn.WordGroup{Kind: limn.Constant, Words: constants})
	}
	return limn.NewWordTable(caseInsensitive, groups...)
}

func scanStringDelim(src string, start, bodyPos int, closeDelim string, multiline, raw, escapes bool, e *limn.Emitter) int {
	n := len(src)
	if raw {
		if len(closeDelim) == 1 {
			q := closeDelim[0]
			if idx := strings.IndexByte(src[bodyPos:], q); idx >= 0 {
				end := bodyPos + idx + 1
				if !multiline {
					if nl := strings.IndexByte(src[bodyPos:bodyPos+idx], '\n'); nl >= 0 {
						end = bodyPos + nl
					}
				}
				e.Emit(start, end, limn.String)
				return end
			}
		} else if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
			end := bodyPos + idx + len(closeDelim)
			e.Emit(start, end, limn.String)
			return end
		}
		end := n
		if !multiline {
			if nl := strings.IndexByte(src[bodyPos:], '\n'); nl >= 0 {
				end = bodyPos + nl
			}
		}
		e.Emit(start, end, limn.String)
		return end
	}

	i := bodyPos
	segStart := start
	for i < n {
		ch := src[i]
		if ch == '\n' && !multiline {
			e.Emit(segStart, i, limn.String)
			return i
		}
		if len(closeDelim) == 1 {
			if ch == closeDelim[0] {
				i++
				e.Emit(segStart, i, limn.String)
				return i
			}
		} else if len(src)-i >= len(closeDelim) && src[i:i+len(closeDelim)] == closeDelim {
			i += len(closeDelim)
			e.Emit(segStart, i, limn.String)
			return i
		}
		if ch == '\\' {
			escEnd := cursor.ScanEscape(src, i)
			if escapes {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, escEnd, limn.Escape)
				segStart = escEnd
			}
			i = escEnd
			continue
		}
		i++
	}
	e.Emit(segStart, n, limn.String)
	return n
}

func tryPrefixIdent(src string, pos int, extra *[256]bool, kind limn.TokenKind, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n || !cursor.IsIdentStart(src[pos+1]) {
		return 0
	}
	end := pos + 2
	if extra != nil {
		for end < n && (cursor.IsIdentCont(src[end]) || extra[src[end]]) {
			end++
		}
	} else {
		for end < n && cursor.IsIdentCont(src[end]) {
			end++
		}
	}
	e.Emit(pos, end, kind)
	return end
}

const (
	ccOther uint8 = iota
	ccSpace
	ccIdent
	ccDigit
	ccPunct
	ccOper
	ccQuote
	ccDot
	ccRule
)

const (
	cfIdentStart uint8 = 1 << iota
	cfIdentCont
	cfCustom
	cfPrefixIdent
	cfPunct
	cfOper
	cfLineComment
	cfBlockComment
)

const (
	qfQuote uint8 = 1 << iota
	qfMulti
	qfRaw
	qfInterp
)

type compiledHook struct {
	leadMask [256]bool
	scan     func(src string, pos int, lineStart bool, e *limn.Emitter) int
}

type compiledCode struct {
	cfg            codeConfig
	words          limn.WordTable
	hasTypeAfter   bool
	typeAfterWords limn.WordTable
	hooks          []compiledHook
	hasCustom      bool
	hasPrefixIdent bool
	hasPrefixCont  bool
	prefixCont     [256]bool
	dispatch       [256]uint8
	charFlags      [256]uint8
	quoteFlags     [256]uint8
}

type codeModeKind uint8

const (
	cmRoot codeModeKind = iota
	cmAfterDot
	cmTypeExpect
	cmInterpExpr
	cmInterpNested
	cmInterpStr
)

type codeMode struct {
	kind      codeModeKind
	quote     byte
	triple    bool
	multiline bool
}

func buildCodeGrammar(cfg codeConfig, hooks ...customHook) *limn.Grammar {
	c := &compiledCode{
		cfg:            cfg,
		words:          buildWordTable(cfg.keywords, cfg.types, cfg.constants, cfg.caseInsensitive),
		hasTypeAfter:   cfg.typeAfterKeywords != "",
		hasCustom:      len(hooks) > 0,
		hasPrefixIdent: cfg.prefixIdent.prefixes != "",
		hasPrefixCont:  cfg.prefixIdent.contExtra != "",
	}
	if c.hasTypeAfter {
		c.typeAfterWords = limn.NewWordTable(cfg.caseInsensitive, limn.WordGroup{
			Kind:  limn.Keyword,
			Words: cfg.typeAfterKeywords,
		})
	}

	var startExtra, contExtra [256]bool
	for i := 0; i < len(cfg.identStartExtra); i++ {
		startExtra[cfg.identStartExtra[i]] = true
	}
	for i := 0; i < len(cfg.identContExtra); i++ {
		contExtra[cfg.identContExtra[i]] = true
	}
	for b := 0; b < 256; b++ {
		ch := byte(b)
		if cursor.IsIdentStart(ch) || startExtra[b] {
			c.charFlags[b] |= cfIdentStart
			c.dispatch[b] = ccIdent
		} else if cursor.IsDigit(ch) {
			c.dispatch[b] = ccDigit
		}
		if cursor.IsIdentCont(ch) || startExtra[b] || contExtra[b] {
			c.charFlags[b] |= cfIdentCont
		}
	}
	for _, b := range []byte{' ', '\t', '\n', '\r'} {
		c.dispatch[b] = ccSpace
	}
	const punct = "{}()[].,;:"
	for i := 0; i < len(punct); i++ {
		b := punct[i]
		c.charFlags[b] |= cfPunct
		if c.dispatch[b] == ccOther {
			c.dispatch[b] = ccPunct
		}
	}
	const oper = "+-*/%&|^~!=<>?"
	for i := 0; i < len(oper); i++ {
		b := oper[i]
		c.charFlags[b] |= cfOper
		if c.dispatch[b] == ccOther {
			c.dispatch[b] = ccOper
		}
	}
	for i := 0; i < len(cfg.prefixIdent.contExtra); i++ {
		c.prefixCont[cfg.prefixIdent.contExtra[i]] = true
	}

	for i := 0; i < len(cfg.multilineQuotes); i++ {
		c.quoteFlags[cfg.multilineQuotes[i]] |= qfMulti
	}
	for i := 0; i < len(cfg.rawQuotes); i++ {
		c.quoteFlags[cfg.rawQuotes[i]] |= qfRaw
	}
	var isRule [256]bool
	for i := 0; i < len(cfg.quotes); i++ {
		q := cfg.quotes[i]
		c.quoteFlags[q] |= qfQuote
		isRule[q] = true
	}
	if cfg.interpolation.kind != interpNone {
		for i := 0; i < len(cfg.interpolation.quotes); i++ {
			q := cfg.interpolation.quotes[i]
			if c.quoteFlags[q]&(qfQuote|qfRaw) == qfQuote {
				c.quoteFlags[q] |= qfInterp
			}
		}
	}

	if len(hooks) > 0 {
		c.hooks = make([]compiledHook, len(hooks))
		for hi, h := range hooks {
			c.hooks[hi].scan = h.scan
			for i := 0; i < len(h.leadBytes); i++ {
				b := h.leadBytes[i]
				c.hooks[hi].leadMask[b] = true
				c.charFlags[b] |= cfCustom
				isRule[b] = true
			}
		}
	}
	for i := 0; i < len(cfg.prefixIdent.prefixes); i++ {
		b := cfg.prefixIdent.prefixes[i]
		c.charFlags[b] |= cfPrefixIdent
		isRule[b] = true
	}
	for _, lc := range cfg.lineComments {
		if lc != "" {
			b := lc[0]
			c.charFlags[b] |= cfLineComment
			isRule[b] = true
		}
	}
	if cfg.blockComment[0] != "" {
		b := cfg.blockComment[0][0]
		c.charFlags[b] |= cfBlockComment
		isRule[b] = true
	}
	if cfg.typeAfterArrow {
		isRule['-'] = true
	}
	isRule['.'] = true

	const conflictFlags = cfCustom | cfPrefixIdent | cfLineComment | cfBlockComment
	for b := 0; b < 256; b++ {
		if !isRule[b] {
			continue
		}
		switch {
		case c.quoteFlags[b]&qfQuote != 0 && c.charFlags[b]&conflictFlags == 0 && b != '.' && (!cfg.typeAfterArrow || b != '-'):
			c.dispatch[b] = ccQuote
		case b == '.' && c.charFlags[b]&conflictFlags == 0 && c.quoteFlags[b]&qfQuote == 0:
			c.dispatch[b] = ccDot
		default:
			c.dispatch[b] = ccRule
		}
	}

	return limn.NewGrammar(cfg.name, func(src string, e *limn.Emitter) {
		scanCode(src, c, e)
	}, cfg.aliases...)
}

func scanCode(src string, c *compiledCode, e *limn.Emitter) {
	n := len(src)
	if n == 0 {
		return
	}

	var stack [32]codeMode
	sp := 0
	mode := codeMode{kind: cmRoot}
	i := 0
	lineStart := true
	cfg := &c.cfg
	hasTypeExpect := c.hasTypeAfter || cfg.typeAfterArrow
	var prefixCont *[256]bool
	if c.hasPrefixCont {
		prefixCont = &c.prefixCont
	}

	for i < n && !e.Stopped() {
		switch mode.kind {
		case cmAfterDot:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				lineStart = src[i] == '\n'
				i++
			}
			if i < n && c.charFlags[src[i]]&cfIdentStart != 0 {
				start := i
				i++
				for i < n && c.charFlags[src[i]]&cfIdentCont != 0 {
					i++
				}
				if cursor.HasCallParen(src, i) {
					e.Emit(start, i, limn.Func)
				}
				lineStart = false
			}
			if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = codeMode{kind: cmRoot}
			}

		case cmTypeExpect:
			if !hasTypeExpect {
				mode = codeMode{kind: cmRoot}
				continue
			}
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				lineStart = src[i] == '\n'
				i++
			}
			if i < n && c.charFlags[src[i]]&cfIdentStart != 0 {
				start := i
				i++
				for i < n && c.charFlags[src[i]]&cfIdentCont != 0 {
					i++
				}
				switch c.words.Lookup(src[start:i]) {
				case limn.Keyword:
					e.Emit(start, i, limn.Keyword)
				case limn.Constant:
					e.Emit(start, i, limn.Constant)
				default:
					e.Emit(start, i, limn.Type)
				}
				lineStart = false
			}
			if sp > 0 {
				sp--
				mode = stack[sp]
			} else {
				mode = codeMode{kind: cmRoot}
			}

		case cmInterpStr:
			ik := cfg.interpolation.kind
			if ik == interpNone {
				mode = codeMode{kind: cmRoot}
				continue
			}
			ch := src[i]
			if mode.triple && i+2 < n && ch == mode.quote && src[i+1] == mode.quote && src[i+2] == mode.quote {
				e.Emit(i, i+3, limn.String)
				i += 3
				lineStart = false
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			if !mode.triple && ch == mode.quote {
				e.Emit(i, i+1, limn.String)
				i++
				lineStart = false
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			if !mode.multiline && ch == '\n' {
				i++
				lineStart = true
				if sp > 0 {
					sp--
					mode = stack[sp]
				}
				continue
			}
			matchedInterp := false
			switch ik {
			case interpDollarBrace:
				matchedInterp = ch == '$' && i+1 < n && src[i+1] == '{'
			case interpHashBrace:
				matchedInterp = ch == '#' && i+1 < n && src[i+1] == '{'
			case interpBackslashParen:
				matchedInterp = ch == '\\' && i+1 < n && src[i+1] == '('
			}
			if matchedInterp {
				e.Emit(i, i+2, limn.Keyword)
				i += 2
				lineStart = false
				if sp+1 < len(stack) {
					sp++
					mode = codeMode{kind: cmInterpExpr}
					stack[sp] = mode
				}
				continue
			}
			if cfg.stringEscapes && ch == '\\' {
				escEnd := cursor.ScanEscape(src, i)
				e.Emit(i, escEnd, limn.Escape)
				i = escEnd
				lineStart = src[i-1] == '\n'
				continue
			}
			start := i
			for {
				lineStart = src[i] == '\n'
				i++
				if i >= n {
					break
				}
				b := src[i]
				if b == mode.quote || (!mode.multiline && b == '\n') {
					break
				}
				if b == '\\' && (cfg.stringEscapes || ik == interpBackslashParen) {
					break
				}
				if (ik == interpDollarBrace && b == '$') || (ik == interpHashBrace && b == '#') {
					break
				}
			}
			e.Emit(start, i, limn.String)

		default: // cmRoot, cmInterpExpr, cmInterpNested
			ch := src[i]
			if mode.kind != cmRoot && cfg.interpolation.kind != interpNone {
				var openB, closeB byte = '{', '}'
				if cfg.interpolation.kind == interpBackslashParen {
					openB, closeB = '(', ')'
				}
				if ch == openB {
					e.Emit(i, i+1, limn.Punctuation)
					i++
					lineStart = false
					if sp+1 < len(stack) {
						sp++
						mode = codeMode{kind: cmInterpNested}
						stack[sp] = mode
					}
					continue
				}
				if ch == closeB {
					kind := limn.Punctuation
					if mode.kind == cmInterpExpr {
						kind = limn.Keyword
					}
					e.Emit(i, i+1, kind)
					i++
					lineStart = false
					if sp > 0 {
						sp--
						mode = stack[sp]
					}
					continue
				}
			}

			switch c.dispatch[ch] {
			case ccRule:
				cf := c.charFlags[ch]
				if ch == '.' && i+1 < n && cursor.IsDigit(src[i+1]) {
					end := cursor.ScanNumber(src, i)
					e.Emit(i, end, limn.Number)
					i = end
					lineStart = false
					continue
				}
				if c.hasCustom && cf&cfCustom != 0 {
					matched := false
					for hIdx := range c.hooks {
						if !c.hooks[hIdx].leadMask[ch] {
							continue
						}
						if next := c.hooks[hIdx].scan(src, i, lineStart, e); next > i {
							i = next
							lineStart = src[i-1] == '\n'
							matched = true
							break
						}
					}
					if matched {
						continue
					}
				}
				if c.hasPrefixIdent && cf&cfPrefixIdent != 0 {
					if next := tryPrefixIdent(src, i, prefixCont, limn.Variable, e); next > i {
						i = next
						lineStart = false
						continue
					}
				}
				if cf&cfLineComment != 0 {
					matchedLC := false
					for _, lc := range cfg.lineComments {
						if strings.HasPrefix(src[i:], lc) {
							body := i + len(lc)
							end := n
							if nl := strings.IndexByte(src[body:], '\n'); nl >= 0 {
								end = body + nl
							}
							cursor.EmitCommentWithTodo(src, i, end, e)
							i = end
							lineStart = false
							matchedLC = true
							break
						}
					}
					if matchedLC {
						continue
					}
				}
				if cf&cfBlockComment != 0 {
					if openS := cfg.blockComment[0]; openS != "" && strings.HasPrefix(src[i:], openS) {
						cur := cursor.Cursor{Src: src, Pos: i + len(openS)}
						if cfg.nestedBlockComments {
							cur.ScanNestedComment(openS, cfg.blockComment[1])
						} else {
							cur.ScanUntil(cfg.blockComment[1])
						}
						cursor.EmitCommentWithTodo(src, i, cur.Pos, e)
						i = cur.Pos
						lineStart = i > 0 && src[i-1] == '\n'
						continue
					}
				}
				if c.quoteFlags[ch]&qfQuote != 0 {
					goto emitQuote
				}
				if ch == '-' && cfg.typeAfterArrow && i+1 < n && src[i+1] == '>' {
					e.Emit(i, i+2, limn.Operator)
					i += 2
					lineStart = false
					if sp+1 < len(stack) {
						sp++
						mode = codeMode{kind: cmTypeExpect}
						stack[sp] = mode
					}
					continue
				}
				if ch == '.' {
					goto emitDot
				}
				switch {
				case cf&cfIdentStart != 0:
					goto emitIdent
				case cf&cfPunct != 0:
					goto emitPunct
				case cf&cfOper != 0:
					goto emitOper
				default:
					lineStart = false
					i++
					continue
				}

			case ccQuote:
				goto emitQuote

			case ccDot:
				goto emitDot

			case ccSpace:
				if ch == '\n' {
					lineStart = true
				}
				i++
			wsLoop:
				for i < n {
					switch src[i] {
					case '\n':
						lineStart = true
						i++
					case ' ', '\t', '\r':
						i++
					default:
						break wsLoop
					}
				}
				continue

			case ccIdent:
				goto emitIdent

			case ccDigit:
				end := cursor.ScanNumber(src, i)
				e.Emit(i, end, limn.Number)
				i = end
				lineStart = false
				continue

			case ccPunct:
				goto emitPunct

			case ccOper:
				goto emitOper

			default: // ccOther
				lineStart = false
				i++
				for i < n && c.dispatch[src[i]] == ccOther {
					i++
				}
				continue
			}

		emitQuote:
			{
				qf := c.quoteFlags[ch]
				if cfg.tripleQuotes && i+2 < n && src[i+1] == ch && src[i+2] == ch {
					if qf&qfInterp != 0 {
						e.Emit(i, i+3, limn.String)
						i += 3
						lineStart = false
						if sp+1 < len(stack) {
							sp++
							mode = codeMode{kind: cmInterpStr, quote: ch, triple: true, multiline: true}
							stack[sp] = mode
						}
					} else {
						i = scanStringDelim(src, i, i+3, src[i:i+3], true, qf&qfRaw != 0, cfg.stringEscapes, e)
						lineStart = i > 0 && src[i-1] == '\n'
					}
					continue
				}
				if qf&qfInterp != 0 {
					e.Emit(i, i+1, limn.String)
					i++
					lineStart = false
					if sp+1 < len(stack) {
						sp++
						mode = codeMode{kind: cmInterpStr, quote: ch, triple: false, multiline: qf&qfMulti != 0}
						stack[sp] = mode
					}
				} else {
					i = scanStringDelim(src, i, i+1, src[i:i+1], qf&qfMulti != 0, qf&qfRaw != 0, cfg.stringEscapes, e)
					lineStart = i > 0 && src[i-1] == '\n'
				}
				continue
			}

		emitDot:
			{
				if i+1 < n && cursor.IsDigit(src[i+1]) {
					end := cursor.ScanNumber(src, i)
					e.Emit(i, end, limn.Number)
					i = end
				} else if i+2 < n && src[i+1] == '.' && src[i+2] == '.' {
					e.Emit(i, i+3, limn.Punctuation)
					i += 3
				} else if i+1 < n && src[i+1] == '.' {
					e.Emit(i, i+2, limn.Punctuation)
					i += 2
				} else {
					e.Emit(i, i+1, limn.Punctuation)
					i++
					if sp+1 < len(stack) {
						sp++
						mode = codeMode{kind: cmAfterDot}
						stack[sp] = mode
					}
				}
				lineStart = false
				continue
			}

		emitIdent:
			{
				start := i
				i++
				for i < n && c.charFlags[src[i]]&cfIdentCont != 0 {
					i++
				}
				if cfg.bangMacros && i < n && src[i] == '!' && (i+1 >= n || src[i+1] != '=') {
					i++
					e.Emit(start, i, limn.Func)
					lineStart = false
					continue
				}
				w := src[start:i]
				kind := c.words.Lookup(w)
				switch kind {
				case limn.Keyword:
					e.Emit(start, i, limn.Keyword)
					if c.hasTypeAfter && c.typeAfterWords.Lookup(w) == limn.Keyword && sp+1 < len(stack) {
						sp++
						mode = codeMode{kind: cmTypeExpect}
						stack[sp] = mode
					}
				case limn.Type, limn.Constant:
					e.Emit(start, i, kind)
				case limn.Plain:
					if cursor.HasCallParen(src, i) {
						e.Emit(start, i, limn.Func)
					}
				}
				lineStart = false
				continue
			}

		emitPunct:
			{
				start := i
				i++
				if mode.kind != cmRoot && cfg.interpolation.kind != interpNone {
					var openB, closeB byte = '{', '}'
					if cfg.interpolation.kind == interpBackslashParen {
						openB, closeB = '(', ')'
					}
					for i < n {
						b := src[i]
						if c.dispatch[b] != ccPunct || b == openB || b == closeB {
							break
						}
						i++
					}
				} else {
					for i < n && c.dispatch[src[i]] == ccPunct {
						i++
					}
				}
				e.Emit(start, i, limn.Punctuation)
				lineStart = false
				continue
			}

		emitOper:
			{
				start := i
				i++
				for i < n && c.dispatch[src[i]] == ccOper {
					i++
				}
				e.Emit(start, i, limn.Operator)
				lineStart = false
				continue
			}
		}
	}
}
