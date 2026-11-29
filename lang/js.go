package lang

import (
	"strings"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
)

var jsGram, tsGram, jsxGram, tsxGram onceGrammar

const (
	jsKeywords = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield"
	tsKeywords = jsKeywords + " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using"
	tsTypes    = "any bigint boolean never number object string symbol unknown void"
	jsConsts   = "true false null undefined NaN Infinity"
)

type jsMode uint8

const (
	jmExpr jsMode = iota
	jmVal
	jmAfterDot
	jmObjKey
	jmObjExpr
	jmObjVal
	jmSwitchHead
	jmSwitchExpr
	jmSwitchVal
	jmTemplate
	jmTplExpr
	jmTplVal
	jmTypeName
)

func (m jsMode) isExpr() bool {
	return m == jmExpr || m == jmObjKey || m == jmObjExpr || m == jmSwitchExpr || m == jmTplExpr
}

func (m jsMode) exprPair() jsMode {
	switch m {
	case jmObjKey, jmObjExpr, jmObjVal:
		return jmObjExpr
	case jmSwitchExpr, jmSwitchVal:
		return jmSwitchExpr
	case jmTplExpr, jmTplVal:
		return jmTplExpr
	default:
		return jmExpr
	}
}

func (m jsMode) valPair() jsMode {
	switch m {
	case jmObjKey, jmObjExpr, jmObjVal:
		return jmObjVal
	case jmSwitchExpr, jmSwitchVal:
		return jmSwitchVal
	case jmTplExpr, jmTplVal:
		return jmTplVal
	default:
		return jmVal
	}
}

const (
	jdOther uint8 = iota
	jdSpace
	jdIdent
	jdDigit
	jdQuote
	jdBacktick
	jdSlash
	jdDot
	jdOpenGroup
	jdOpenBrace
	jdModePunct
	jdEq
	jdPlus
	jdMinus
	jdAt
	jdLt
	jdOper
)

var jsDispatch = func() [256]uint8 {
	var t [256]uint8
	for b := 0; b < 256; b++ {
		c := byte(b)
		if cursor.IsIdentStart(c) || c == '$' {
			t[b] = jdIdent
		} else if cursor.IsDigit(c) {
			t[b] = jdDigit
		}
	}
	for _, b := range []byte{' ', '\t', '\n', '\r'} {
		t[b] = jdSpace
	}
	t['"'] = jdQuote
	t['\''] = jdQuote
	t['`'] = jdBacktick
	t['/'] = jdSlash
	t['.'] = jdDot
	t['('] = jdOpenGroup
	t['['] = jdOpenGroup
	t['{'] = jdOpenBrace
	for _, b := range []byte{')', ']', '}', ',', ';', ':'} {
		t[b] = jdModePunct
	}
	t['='] = jdEq
	t['+'] = jdPlus
	t['-'] = jdMinus
	t['@'] = jdAt
	t['<'] = jdLt
	for _, b := range []byte{'*', '%', '&', '|', '^', '~', '!', '>', '?'} {
		t[b] = jdOper
	}
	return t
}()

func isJSIdentStart(c byte) bool {
	return cursor.IsIdentStart(c) || c == '$'
}

func isJSIdentCont(c byte) bool {
	return cursor.IsIdentCont(c) || c == '$'
}

func isJSPlainPunct(m jsMode, c byte) bool {
	switch c {
	case ':':
		return m != jmObjKey
	case ',', ';':
		return m == jmExpr || m == jmVal || m == jmSwitchExpr || m == jmSwitchVal || m == jmTplExpr || m == jmTplVal
	case ')', ']':
		return m != jmExpr && m != jmVal
	}
	return false
}

func isJSPlainOper(jsx bool, c byte) bool {
	switch c {
	case '*', '%', '&', '|', '^', '~', '!', '>', '?':
		return true
	case '<':
		return !jsx
	}
	return false
}

func jsPopMode(stack *[64]jsMode, sp *int) jsMode {
	if *sp > 0 {
		*sp--
		return stack[*sp]
	}
	return jmExpr
}

func jsSwapMode(stack *[64]jsMode, sp int, target jsMode) jsMode {
	stack[sp] = target
	return target
}

func jsPushMode(stack *[64]jsMode, sp *int, cur, target jsMode) jsMode {
	if *sp+1 < len(stack) {
		*sp++
		stack[*sp] = target
		return target
	}
	return cur
}

func jsSwapPushMode(stack *[64]jsMode, sp *int, retState, target jsMode) jsMode {
	stack[*sp] = retState
	if *sp+1 < len(stack) {
		*sp++
		stack[*sp] = target
		return target
	}
	return retState
}

func scanJSComment(src string, i, n int, e *limn.Emitter) (int, bool) {
	if i+1 >= n || src[i] != '/' {
		return i, false
	}
	if src[i+1] == '/' {
		end := n
		if nl := strings.IndexByte(src[i+2:], '\n'); nl >= 0 {
			end = i + 2 + nl
		}
		cursor.EmitCommentWithTodo(src, i, end, e)
		return end, true
	}
	if src[i+1] == '*' {
		cur := cursor.Cursor{Src: src, Pos: i + 2}
		cur.ScanUntil("*/")
		cursor.EmitCommentWithTodo(src, i, cur.Pos, e)
		return cur.Pos, true
	}
	return i, false
}

func scanJS(src string, words *limn.WordTable, typed, jsx bool, self *limn.Grammar, e *limn.Emitter) {
	n := len(src)
	if n == 0 {
		return
	}

	var stack [64]jsMode
	sp := 0
	mode := jmExpr
	i := 0

	for i < n && !e.Stopped() {
		switch mode {
		case jmAfterDot:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				i++
			}
			if next, ok := scanJSComment(src, i, n, e); ok {
				i = next
				continue
			}
			if i < n && isJSIdentStart(src[i]) {
				start := i
				i++
				for i < n && isJSIdentCont(src[i]) {
					i++
				}
				if hasJSCallParen(src, i) || isJSFuncRHS(src, i) {
					e.Emit(start, i, limn.Func)
				}
			}
			mode = jsPopMode(&stack, &sp)

		case jmTypeName:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				i++
			}
			if i < n && isJSIdentStart(src[i]) {
				start := i
				i++
				for i < n && isJSIdentCont(src[i]) {
					i++
				}
				switch words.Lookup(src[start:i]) {
				case limn.Keyword:
					e.Emit(start, i, limn.Keyword)
				case limn.Constant:
					e.Emit(start, i, limn.Constant)
				default:
					e.Emit(start, i, limn.Type)
				}
			}
			mode = jsPopMode(&stack, &sp)

		case jmSwitchHead:
			for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
				i++
			}
			if i >= n {
				return
			}
			if next, ok := scanJSComment(src, i, n, e); ok {
				i = next
				continue
			}
			ch := src[i]
			if ch == '(' {
				e.Emit(i, i+1, limn.Punctuation)
				i++
				mode = jsPushMode(&stack, &sp, mode, jmExpr)
				continue
			}
			if ch == '{' {
				e.Emit(i, i+1, limn.Punctuation)
				i++
				mode = jsSwapMode(&stack, sp, jmSwitchExpr)
				continue
			}
			mode = jsPopMode(&stack, &sp)

		case jmTemplate:
			ch := src[i]
			if ch == '`' {
				e.Emit(i, i+1, limn.String)
				i++
				mode = jsPopMode(&stack, &sp)
				continue
			}
			if ch == '$' && i+1 < n && src[i+1] == '{' {
				e.Emit(i, i+2, limn.Keyword)
				i += 2
				mode = jsPushMode(&stack, &sp, mode, jmTplExpr)
				continue
			}
			if ch == '\\' {
				escEnd := cursor.ScanEscape(src, i)
				e.Emit(i, escEnd, limn.Escape)
				i = escEnd
				continue
			}
			start := i
			for {
				i++
				if i >= n {
					break
				}
				b := src[i]
				if b == '`' || b == '$' || b == '\\' {
					break
				}
			}
			e.Emit(start, i, limn.String)

		default:
			ch := src[i]
			exprState := mode.exprPair()
			valState := mode.valPair()
			isExpr := mode.isExpr()

			switch jsDispatch[ch] {
			case jdSpace:
				i++
				for i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\n' || src[i] == '\r') {
					i++
				}
				continue

			case jdIdent:
				start := i
				i++
				for i < n && isJSIdentCont(src[i]) {
					i++
				}
				w := src[start:i]
				if mode == jmObjKey {
					if hasJSPropColon(src, i) {
						continue
					}
					kwKind := words.Lookup(w)
					if kwKind == limn.Keyword && w == "switch" {
						e.Emit(start, i, limn.Keyword)
						mode = jsPushMode(&stack, &sp, mode, jmSwitchHead)
						continue
					}
					if (kwKind == limn.Plain || !isJSControlFlowWithParen(w)) && hasJSCallParen(src, i) {
						e.Emit(start, i, limn.Func)
						mode = jsSwapMode(&stack, sp, valState)
						continue
					}
				}

				kind := words.Lookup(w)
				if kind == limn.Keyword {
					e.Emit(start, i, limn.Keyword)
					switch w {
					case "switch":
						mode = jsPushMode(&stack, &sp, mode, jmSwitchHead)
						continue
					case "class", "enum", "extends", "implements", "new", "instanceof":
						mode = jsPushMode(&stack, &sp, mode, jmTypeName)
						continue
					case "interface", "type", "as", "satisfies":
						if typed {
							mode = jsPushMode(&stack, &sp, mode, jmTypeName)
							continue
						}
					}
					if canJSKeywordPrecedeRegex(w) {
						mode = jsSwapMode(&stack, sp, exprState)
					} else {
						mode = jsSwapMode(&stack, sp, valState)
					}
					continue
				}
				if kind == limn.Plain && (hasJSCallParen(src, i) || isJSFuncRHS(src, i)) {
					kind = limn.Func
				}
				if kind != limn.Plain {
					e.Emit(start, i, kind)
				}
				mode = jsSwapMode(&stack, sp, valState)
				continue

			case jdDigit:
				end := cursor.ScanNumber(src, i)
				e.Emit(i, end, limn.Number)
				i = end
				mode = jsSwapMode(&stack, sp, valState)
				continue

			case jdQuote:
				i = scanStringDelim(src, i, i+1, src[i:i+1], false, false, true, e)
				mode = jsSwapMode(&stack, sp, valState)
				continue

			case jdBacktick:
				e.Emit(i, i+1, limn.String)
				i++
				mode = jsSwapPushMode(&stack, &sp, valState, jmTemplate)
				continue

			case jdSlash:
				if next, ok := scanJSComment(src, i, n, e); ok {
					i = next
					continue
				}
				if isExpr {
					if end := trySlashRegex(src, i, false, "dgimsuvy", e); end > i {
						i = end
						mode = jsSwapMode(&stack, sp, valState)
						continue
					}
				}
				goto emitJSOper

			case jdDot:
				if i+1 < n && cursor.IsDigit(src[i+1]) {
					end := cursor.ScanNumber(src, i)
					e.Emit(i, end, limn.Number)
					i = end
					mode = jsSwapMode(&stack, sp, valState)
					continue
				}
				if i+2 < n && src[i+1] == '.' && src[i+2] == '.' {
					e.Emit(i, i+3, limn.Punctuation)
					i += 3
				} else {
					e.Emit(i, i+1, limn.Punctuation)
					i++
					mode = jsSwapPushMode(&stack, &sp, valState, jmAfterDot)
				}
				continue

			case jdOpenGroup:
				e.Emit(i, i+1, limn.Punctuation)
				i++
				mode = jsSwapPushMode(&stack, &sp, valState, jmExpr)
				continue

			case jdOpenBrace:
				e.Emit(i, i+1, limn.Punctuation)
				i++
				mode = jsSwapPushMode(&stack, &sp, valState, jmObjKey)
				continue

			case jdModePunct:
				switch mode {
				case jmExpr, jmVal:
					if ch == ')' || ch == ']' || ch == '}' {
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsPopMode(&stack, &sp)
						continue
					}
				case jmObjKey:
					switch ch {
					case ',', ';':
						e.Emit(i, i+1, limn.Punctuation)
						i++
						continue
					case ':':
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsSwapMode(&stack, sp, jmObjExpr)
						continue
					case '}':
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsPopMode(&stack, &sp)
						continue
					}
				case jmObjExpr, jmObjVal:
					switch ch {
					case ',', ';':
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsSwapMode(&stack, sp, jmObjKey)
						continue
					case '}':
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsPopMode(&stack, &sp)
						continue
					}
				case jmSwitchExpr, jmSwitchVal:
					if ch == '}' {
						e.Emit(i, i+1, limn.Punctuation)
						i++
						mode = jsPopMode(&stack, &sp)
						continue
					}
				case jmTplExpr, jmTplVal:
					if ch == '}' {
						e.Emit(i, i+1, limn.Keyword)
						i++
						mode = jsPopMode(&stack, &sp)
						continue
					}
				}
				goto emitJSPunct

			case jdEq:
				if i+1 < n && src[i+1] == '>' {
					e.Emit(i, i+2, limn.Keyword)
					i += 2
					mode = jsSwapMode(&stack, sp, exprState)
					continue
				}
				goto emitJSOper

			case jdPlus, jdMinus:
				if i+1 < n && src[i+1] == ch {
					e.Emit(i, i+2, limn.Operator)
					i += 2
					mode = jsSwapMode(&stack, sp, valState)
					continue
				}
				goto emitJSOper

			case jdAt:
				if typed && i+1 < n && cursor.IsIdentStart(src[i+1]) {
					end := i + 2
					for end < n && cursor.IsIdentCont(src[end]) {
						end++
					}
					e.Emit(i, end, limn.Variable)
					i = end
					continue
				}
				i++
				continue

			case jdLt:
				if jsx && (isExpr || (i+1 < n && src[i+1] == '/')) {
					if end := tryJSXTag(src, i, self, e); end > i {
						i = end
						mode = jsSwapMode(&stack, sp, valState)
						continue
					}
				}
				goto emitJSOper

			case jdOper:
				goto emitJSOper

			default: // jdOther
				i++
				for i < n && jsDispatch[src[i]] == jdOther {
					i++
				}
				continue
			}

		emitJSPunct:
			{
				start := i
				i++
				for i < n && isJSPlainPunct(mode, src[i]) {
					i++
				}
				e.Emit(start, i, limn.Punctuation)
				mode = jsSwapMode(&stack, sp, exprState)
				continue
			}

		emitJSOper:
			{
				start := i
				i++
				for i < n && isJSPlainOper(jsx, src[i]) {
					i++
				}
				e.Emit(start, i, limn.Operator)
				mode = jsSwapMode(&stack, sp, exprState)
				continue
			}
		}
	}
}

func buildJSGrammar(name, keywords, types string, typed, jsx bool, aliases ...string) *limn.Grammar {
	words := buildWordTable(keywords, types, jsConsts, false)
	var self *limn.Grammar
	self = limn.NewGrammar(name, func(src string, e *limn.Emitter) {
		scanJS(src, &words, typed, jsx, self, e)
	}, aliases...)
	return self
}

// JS returns the JavaScript grammar.
func JS() *limn.Grammar {
	return jsGram.get(func() *limn.Grammar {
		return buildJSGrammar("js", jsKeywords, "", false, false, "javascript", "mjs", "cjs")
	})
}

// TS returns the TypeScript grammar.
func TS() *limn.Grammar {
	return tsGram.get(func() *limn.Grammar {
		return buildJSGrammar("ts", tsKeywords, tsTypes, true, false, "typescript", "mts", "cts")
	})
}

// JSX returns the JSX grammar.
func JSX() *limn.Grammar {
	return jsxGram.get(func() *limn.Grammar {
		return buildJSGrammar("jsx", jsKeywords, "", false, true)
	})
}

// TSX returns the TSX grammar.
func TSX() *limn.Grammar {
	return tsxGram.get(func() *limn.Grammar {
		return buildJSGrammar("tsx", tsKeywords, tsTypes, true, true)
	})
}

func isJSControlFlowWithParen(w string) bool {
	switch w {
	case "if", "for", "while", "switch", "catch", "with", "return", "throw", "typeof", "await", "yield", "new", "super", "import", "case":
		return true
	}
	return false
}

func canJSKeywordPrecedeRegex(w string) bool {
	switch w {
	case "this", "super", "debugger":
		return false
	}
	return true
}

func hasJSCallParen(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 < len(src) && src[pos] == '?' && src[pos+1] == '.' {
		pos += 2
		for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	return pos < len(src) && src[pos] == '('
}

func hasJSPropColon(src string, pos int) bool {
	for pos < len(src) && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 < len(src) && src[pos] == '?' && src[pos+1] == ':' {
		return true
	}
	return pos < len(src) && src[pos] == ':' && (pos+1 >= len(src) || src[pos+1] != ':')
}

// skipJSNonCode advances past string literals and comments inside bounded JS lookahead.
func skipJSNonCode(src string, pos, limit int) int {
	ch := src[pos]
	switch ch {
	case '"', '\'', '`':
		pos++
		for pos < limit {
			if src[pos] == '\\' {
				pos += 2
				continue
			}
			if src[pos] == ch {
				return pos + 1
			}
			if src[pos] == '\n' && ch != '`' {
				return pos
			}
			pos++
		}
		return limit
	case '/':
		if pos+1 >= limit {
			return pos
		}
		if src[pos+1] == '/' {
			pos += 2
			for pos < limit && src[pos] != '\n' {
				pos++
			}
			return pos
		}
		if src[pos+1] == '*' {
			pos += 2
			for pos+1 < limit && (src[pos] != '*' || src[pos+1] != '/') {
				pos++
			}
			if pos+1 < limit {
				return pos + 2
			}
			return limit
		}
	}
	return pos
}

// isJSFuncRHS reports whether src[pos:] starts an assignment (`=`) to a function
// expression or arrow function, skipping strings and comments inside parameter/generic lists.
func isJSFuncRHS(src string, pos int) bool {
	limit := len(src)
	if pos+256 < limit {
		limit = pos + 256
	}
	for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+1 >= limit || src[pos] != '=' || src[pos+1] == '=' || src[pos+1] == '>' {
		return false
	}
	pos++
	for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
		pos++
	}
	if pos+6 <= limit && src[pos:pos+5] == "async" && (src[pos+5] == ' ' || src[pos+5] == '\t') {
		pos += 5
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	if pos+8 <= limit && src[pos:pos+8] == "function" && (pos+8 == len(src) || (!cursor.IsIdentCont(src[pos+8]) && src[pos+8] != '$')) {
		return true
	}
	// Optional TypeScript generic parameters: <T, U = () => void>
	if pos < limit && src[pos] == '<' {
		pos++
		depth := 1
		for pos < limit && depth > 0 {
			next := skipJSNonCode(src, pos, limit)
			if next != pos {
				pos = next
				continue
			}
			switch src[pos] {
			case '\n', ';', '{':
				return false
			case '<':
				depth++
			case '>':
				if src[pos-1] != '=' {
					depth--
				}
			}
			pos++
		}
		if depth != 0 {
			return false
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
	}
	if pos < limit && src[pos] == '(' {
		pos++
		depth := 1
		for pos < limit && depth > 0 {
			next := skipJSNonCode(src, pos, limit)
			if next != pos {
				pos = next
				continue
			}
			switch src[pos] {
			case ';':
				return false
			case '(':
				depth++
			case ')':
				depth--
			}
			pos++
		}
		if depth != 0 {
			return false
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
		if pos+1 < limit && src[pos] == '=' && src[pos+1] == '>' {
			return true
		}
		// Optional TypeScript return type annotation: (x: T): R => ...
		if pos < limit && src[pos] == ':' {
			pos++
			retDepth := 0
			for pos < limit {
				next := skipJSNonCode(src, pos, limit)
				if next != pos {
					pos = next
					continue
				}
				switch src[pos] {
				case '\n', ';':
					return false
				case ',', ')':
					if retDepth == 0 {
						return false
					}
					if src[pos] == ')' {
						retDepth--
					}
				case '(', '[', '{', '<':
					retDepth++
				case ']', '}':
					if retDepth > 0 {
						retDepth--
					}
				case '>':
					if retDepth > 0 && src[pos-1] != '=' {
						retDepth--
					}
				case '=':
					if pos+1 < limit && src[pos+1] == '>' {
						return true
					}
				}
				pos++
			}
		}
		return false
	}
	// Single-parameter arrow without parens: x => ...
	if pos < limit && (cursor.IsIdentStart(src[pos]) || src[pos] == '$') {
		pos++
		for pos < limit && (cursor.IsIdentCont(src[pos]) || src[pos] == '$') {
			pos++
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
		return pos+1 < limit && src[pos] == '=' && src[pos+1] == '>'
	}
	return false
}

func tryJSXTag(src string, pos int, exprLang *limn.Grammar, e *limn.Emitter) int {
	n := len(src)
	if pos+1 >= n {
		return 0
	}
	next := src[pos+1]
	// Opening `<Tag`, closing `</Tag>`, or fragment `<>` / `</>`.
	if next != '>' && next != '/' && !cursor.IsIdentStart(next) && next != '$' {
		return 0
	}
	cur := cursor.Cursor{Src: src, Pos: pos}
	if cur.HasPrefix("<>") {
		e.Emit(pos, pos+2, limn.Punctuation)
		return pos + 2
	}
	if cur.HasPrefix("</>") {
		e.Emit(pos, pos+3, limn.Punctuation)
		return pos + 3
	}
	isClose := next == '/'
	openEnd := pos + 1
	if isClose {
		openEnd = pos + 2
	}
	nameStart := openEnd
	nameEnd := nameStart
	for nameEnd < n && (cursor.IsIdentCont(src[nameEnd]) || src[nameEnd] == '.' || src[nameEnd] == '-') {
		nameEnd++
	}
	if nameEnd == nameStart {
		return 0
	}
	e.Emit(pos, openEnd, limn.Punctuation)
	if src[nameStart] >= 'A' && src[nameStart] <= 'Z' {
		e.Emit(nameStart, nameEnd, limn.Type)
	} else {
		e.Emit(nameStart, nameEnd, limn.Variable)
	}
	cur.Pos = nameEnd
	if isClose {
		cur.SkipWhitespace()
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return cur.Pos + 1
		}
		return cur.Pos
	}

	for cur.Pos < n {
		cur.SkipWhitespace()
		if cur.EOF() {
			return cur.Pos
		}
		if cur.HasPrefix("/>") {
			e.Emit(cur.Pos, cur.Pos+2, limn.Punctuation)
			return cur.Pos + 2
		}
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return cur.Pos + 1
		}
		if cur.Peek() == '{' {
			openPos := cur.Pos
			e.Emit(openPos, openPos+1, limn.Punctuation)
			cur.Pos++
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			e.Embed(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
			continue
		}
		attrStart := cur.Pos
		for cur.Pos < n && (cursor.IsIdentCont(src[cur.Pos]) || src[cur.Pos] == '-' || src[cur.Pos] == ':') {
			cur.Pos++
		}
		if cur.Pos == attrStart {
			cur.Pos++
			continue
		}
		e.Emit(attrStart, cur.Pos, limn.Property)
		cur.SkipWhitespace()
		if cur.Peek() != '=' {
			continue
		}
		e.Emit(cur.Pos, cur.Pos+1, limn.Operator)
		cur.Pos++
		cur.SkipWhitespace()
		switch cur.Peek() {
		case '"', '\'':
			q := cur.Peek()
			vs := cur.Pos
			cur.ScanQuoted(q, false, false)
			e.Emit(vs, cur.Pos, limn.String)
		case '{':
			openPos := cur.Pos
			e.Emit(openPos, openPos+1, limn.Punctuation)
			cur.Pos++
			closed := cur.ScanBalanced('{', '}', true)
			exprEnd := cur.Pos
			if closed {
				exprEnd--
			}
			e.Embed(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
		}
	}
	return cur.Pos
}
