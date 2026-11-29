package lang

import (
	"sync"

	"github.com/ekesti/limn"
)

var (
	jsOnce, tsOnce, jsxOnce, tsxOnce sync.Once
	jsGram, tsGram, jsxGram, tsxGram *limn.Grammar
)

const (
	jsKeywords = "as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield"
	tsKeywords = jsKeywords + " abstract asserts declare implements infer interface is keyof module namespace override private protected public readonly satisfies type using"
	tsTypes    = "any bigint boolean never number object string symbol unknown void"
	jsConsts   = "true false null undefined NaN Infinity"
)

// JS returns the JavaScript grammar.
func JS() *limn.Grammar {
	jsOnce.Do(func() {
		jsGram = buildJSGrammar("js", jsKeywords, "", false, false, "javascript", "mjs", "cjs")
	})
	return jsGram
}

// TS returns the TypeScript grammar.
func TS() *limn.Grammar {
	tsOnce.Do(func() {
		tsGram = buildJSGrammar("ts", tsKeywords, tsTypes, true, false, "typescript", "mts", "cts")
	})
	return tsGram
}

// JSX returns the JSX grammar.
func JSX() *limn.Grammar {
	jsxOnce.Do(func() {
		jsxGram = buildJSGrammar("jsx", jsKeywords, "", false, true)
	})
	return jsxGram
}

// TSX returns the TSX grammar.
func TSX() *limn.Grammar {
	tsxOnce.Do(func() {
		tsxGram = buildJSGrammar("tsx", tsKeywords, tsTypes, true, true)
	})
	return tsxGram
}

const (
	stJSExpr          limn.StateID = iota // 0: expression position (/regex/ and <Tag> allowed)
	stJSVal                               // 1: value position (/ is division, < is comparison)
	stJSAfterDot                          // 2: after '.'
	stJSObjKey                            // 3: start of key/statement inside { ... }
	stJSObjExpr                           // 4: expression inside { ... }
	stJSObjVal                            // 5: value inside { ... }
	stJSSwitchHead                        // 6: between 'switch' and '{'
	stJSSwitchExpr                        // 7: expression inside switch { ... }
	stJSSwitchVal                         // 8: value inside switch { ... }
	stJSTemplate                          // 9: inside `...` template literal
	stJSTplExpr                           // 10: expression inside ${ ... }
	stJSTplVal                            // 11: value inside ${ ... }
	stJSTypeName                          // 12: type name after type-intro keyword
)

func buildJSGrammar(name, keywords, types string, typed, jsx bool, aliases ...string) *limn.Grammar {
	words := buildWordTable(keywords, types, jsConsts, nil, false)
	var self *limn.Grammar

	commonCommentsAndStrings := func(valState limn.StateID) []limn.StateRule {
		rules := []limn.StateRule{
			limn.LineComment("//", true),
			limn.BlockComment("/*", "*/", false, true),
			limn.QuotedString('"', false, false, true).WithTransition(limn.Swap, valState),
			limn.QuotedString('\'', false, false, true).WithTransition(limn.Swap, valState),
			limn.LiteralSwapPush("`", limn.String, valState, stJSTemplate),
			limn.Literal("...", limn.Punctuation, limn.Stay, 0),
			limn.LiteralSwapPush(".", limn.Punctuation, valState, stJSAfterDot),
		}
		if typed {
			rules = append(rules, limn.PrefixIdent('@', "", limn.Variable))
		}
		return rules
	}

	addExprPrefixRules := func(rules []limn.StateRule, valState limn.StateID) []limn.StateRule {
		rules = append(rules, limn.CustomRule("/", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
			return tryJSSlashRegex(src, pos, valState, e)
		}))
		if jsx {
			rules = append(rules, limn.CustomRule("<", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
				return tryJSXTag(src, pos, valState, self, e)
			}))
		}
		return rules
	}

	addValPrefixRules := func(rules []limn.StateRule, valState limn.StateID) []limn.StateRule {
		if jsx {
			rules = append(rules, limn.CustomRule("<", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
				if pos+1 < len(src) && src[pos+1] == '/' {
					return tryJSXTag(src, pos, valState, self, e)
				}
				return limn.StepResult{}
			}))
		}
		return rules
	}

	groupOpenRules := func(valState limn.StateID) []limn.StateRule {
		return []limn.StateRule{
			limn.LiteralSwapPush("(", limn.Punctuation, valState, stJSExpr),
			limn.LiteralSwapPush("[", limn.Punctuation, valState, stJSExpr),
			limn.LiteralSwapPush("{", limn.Punctuation, valState, stJSObjKey),
		}
	}

	operRules := func(exprState, valState limn.StateID) []limn.StateRule {
		return []limn.StateRule{
			limn.Literal("=>", limn.Keyword, limn.Swap, exprState),
			limn.Literal("++", limn.Operator, limn.Swap, valState),
			limn.Literal("--", limn.Operator, limn.Swap, valState),
		}
	}

	makePair := func(exprState, valState limn.StateID, isExpr bool, extraExpr, extraVal, closeRules []limn.StateRule) limn.State {
		var rules []limn.StateRule
		rules = append(rules, commonCommentsAndStrings(valState)...)
		if isExpr {
			rules = addExprPrefixRules(rules, valState)
		} else {
			rules = addValPrefixRules(rules, valState)
		}
		rules = append(rules, groupOpenRules(valState)...)
		rules = append(rules, closeRules...)
		rules = append(rules, operRules(exprState, valState)...)
		if isExpr {
			rules = append(rules, extraExpr...)
		} else {
			rules = append(rules, extraVal...)
		}

		hook := makeJSIdentHook(valState, exprState, false, typed)

		return limn.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			NumAction:       limn.Swap,
			NumTarget:       valState,
			Punct:           true,
			PunctAction:     limn.Swap,
			PunctTarget:     exprState,
			Operators:       true,
			OperAction:      limn.Swap,
			OperTarget:      exprState,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: "$",
			IdentHook:       hook,
			Rules:           rules,
		}
	}

	rootClose := []limn.StateRule{
		limn.Literal(")", limn.Punctuation, limn.Pop, 0),
		limn.Literal("]", limn.Punctuation, limn.Pop, 0),
		limn.Literal("}", limn.Punctuation, limn.Pop, 0),
	}
	objExtra := []limn.StateRule{
		limn.Literal(",", limn.Punctuation, limn.Swap, stJSObjKey),
		limn.Literal(";", limn.Punctuation, limn.Swap, stJSObjKey),
		limn.Literal("}", limn.Punctuation, limn.Pop, 0),
	}
	switchClose := []limn.StateRule{
		limn.Literal("}", limn.Punctuation, limn.Pop, 0),
	}
	tplClose := []limn.StateRule{
		limn.Literal("}", limn.Keyword, limn.Pop, 0),
	}

	states := make([]limn.State, 13)
	states[stJSExpr] = makePair(stJSExpr, stJSVal, true, nil, nil, rootClose)
	states[stJSVal] = makePair(stJSExpr, stJSVal, false, nil, nil, rootClose)

	states[stJSAfterDot] = limn.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		ExtraIdentBytes: "$",
		Rules: []limn.StateRule{
			limn.LineComment("//", true),
			limn.BlockComment("/*", "*/", false, true),
		},
		IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
			if hasJSCallParen(src, end) || isJSFuncRHS(src, end) {
				e.Emit(start, end, limn.Func)
			}
			return end, limn.Pop, 0
		},
	}

	objKeyRules := append([]limn.StateRule{}, commonCommentsAndStrings(stJSObjVal)...)
	objKeyRules = addExprPrefixRules(objKeyRules, stJSObjVal)
	objKeyRules = append(objKeyRules, groupOpenRules(stJSObjVal)...)
	objKeyRules = append(objKeyRules,
		limn.Literal(",", limn.Punctuation, limn.Stay, 0),
		limn.Literal(";", limn.Punctuation, limn.Stay, 0),
		limn.Literal(":", limn.Punctuation, limn.Swap, stJSObjExpr),
		limn.Literal("}", limn.Punctuation, limn.Pop, 0),
	)
	objKeyRules = append(objKeyRules, operRules(stJSObjExpr, stJSObjVal)...)
	states[stJSObjKey] = limn.State{
		Whitespace:      true,
		Numbers:         true,
		LeadingDotNum:   true,
		NumAction:       limn.Swap,
		NumTarget:       stJSObjVal,
		Punct:           true,
		PunctAction:     limn.Swap,
		PunctTarget:     stJSObjExpr,
		Operators:       true,
		OperAction:      limn.Swap,
		OperTarget:      stJSObjExpr,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: "$",
		IdentHook:       makeJSIdentHook(stJSObjVal, stJSObjExpr, true, typed),
		Rules:           objKeyRules,
	}

	states[stJSObjExpr] = makePair(stJSObjExpr, stJSObjVal, true, objExtra, objExtra, nil)
	states[stJSObjVal] = makePair(stJSObjExpr, stJSObjVal, false, objExtra, objExtra, nil)

	states[stJSSwitchHead] = limn.State{
		PopOnMiss:  true,
		Whitespace: true,
		Rules: []limn.StateRule{
			limn.LineComment("//", true),
			limn.BlockComment("/*", "*/", false, true),
			limn.Literal("(", limn.Punctuation, limn.Push, stJSExpr),
			limn.Literal("{", limn.Punctuation, limn.Swap, stJSSwitchExpr),
		},
	}
	states[stJSSwitchExpr] = makePair(stJSSwitchExpr, stJSSwitchVal, true, nil, nil, switchClose)
	states[stJSSwitchVal] = makePair(stJSSwitchExpr, stJSSwitchVal, false, nil, nil, switchClose)

	states[stJSTemplate] = limn.State{
		Default: limn.String,
		Rules: []limn.StateRule{
			limn.Literal("`", limn.String, limn.Pop, 0),
			limn.Literal("${", limn.Keyword, limn.Push, stJSTplExpr),
			limn.EscapeRule(limn.Escape),
		},
	}
	states[stJSTplExpr] = makePair(stJSTplExpr, stJSTplVal, true, nil, nil, tplClose)
	states[stJSTplVal] = makePair(stJSTplExpr, stJSTplVal, false, nil, nil, tplClose)

	states[stJSTypeName] = limn.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: "$",
		IdentHook: func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
			w := src[start:end]
			switch wt.Lookup(w) {
			case limn.Keyword:
				e.Emit(start, end, limn.Keyword)
			case limn.Constant:
				e.Emit(start, end, limn.Constant)
			default:
				e.Emit(start, end, limn.Type)
			}
			return end, limn.Pop, 0
		},
	}

	self = limn.NewStateGrammar(name, states, aliases...)
	return self
}

func makeJSIdentHook(valState, exprState limn.StateID, objKey, typed bool) limn.IdentFunc {
	return func(src string, start, end int, words *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
		w := src[start:end]
		if objKey {
			if hasJSPropColon(src, end) {
				return end, limn.Stay, 0
			}
			kwKind := words.Lookup(w)
			if kwKind == limn.Keyword && w == "switch" {
				e.Emit(start, end, limn.Keyword)
				return end, limn.Push, stJSSwitchHead
			}
			if (kwKind == limn.Plain || !isJSControlFlowWithParen(w)) && hasJSCallParen(src, end) {
				e.Emit(start, end, limn.Func)
				return end, limn.Swap, valState
			}
		}

		kind := words.Lookup(w)
		if kind == limn.Keyword {
			e.Emit(start, end, limn.Keyword)
			switch w {
			case "switch":
				return end, limn.Push, stJSSwitchHead
			case "class", "enum", "extends", "implements", "new", "instanceof":
				return end, limn.Push, stJSTypeName
			case "interface", "type", "as", "satisfies":
				if typed {
					return end, limn.Push, stJSTypeName
				}
			}
			if canJSKeywordPrecedeRegex(w) {
				return end, limn.Swap, exprState
			}
			return end, limn.Swap, valState
		}
		if kind == limn.Plain && (hasJSCallParen(src, end) || isJSFuncRHS(src, end)) {
			kind = limn.Func
		}
		if kind != limn.Plain {
			e.Emit(start, end, kind)
		}
		return end, limn.Swap, valState
	}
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
	if pos+8 <= limit && src[pos:pos+8] == "function" && (pos+8 == len(src) || (!isIdentByte(src[pos+8]) && src[pos+8] != '$')) {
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
	if pos < limit && (isIdentStartByte(src[pos]) || src[pos] == '$') {
		pos++
		for pos < limit && (isIdentByte(src[pos]) || src[pos] == '$') {
			pos++
		}
		for pos < limit && (src[pos] == ' ' || src[pos] == '\t') {
			pos++
		}
		return pos+1 < limit && src[pos] == '=' && src[pos+1] == '>'
	}
	return false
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

func tryJSSlashRegex(src string, pos int, valState limn.StateID, e *limn.Emitter) limn.StepResult {
	n := len(src)
	i := pos + 1
	if i >= n || src[i] == '/' || src[i] == '*' || src[i] == '\n' {
		return limn.StepResult{}
	}
	inClass := false
	for i < n {
		ch := src[i]
		if ch == '\n' {
			return limn.StepResult{}
		}
		if ch == '\\' {
			i += 2
			continue
		}
		if ch == '[' {
			inClass = true
			i++
			continue
		}
		if ch == ']' {
			inClass = false
			i++
			continue
		}
		if ch == '/' && !inClass {
			i++
			for i < n && isRegexFlagByte(src[i]) {
				i++
			}
			e.Embed(src, pos, i, "regex", limn.String)
			return limn.StepResult{End: i, Action: limn.Swap, Target: valState, OK: true}
		}
		i++
	}
	return limn.StepResult{}
}

func isRegexFlagByte(ch byte) bool {
	switch ch {
	case 'd', 'g', 'i', 'm', 's', 'u', 'v', 'y':
		return true
	}
	return false
}

func tryJSXTag(src string, pos int, valState limn.StateID, exprLang *limn.Grammar, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if pos+1 >= n {
		return limn.StepResult{}
	}
	next := src[pos+1]
	// Opening `<Tag`, closing `</Tag>`, or fragment `<>` / `</>`.
	if next != '>' && next != '/' && !isIdentStartByte(next) && next != '$' {
		return limn.StepResult{}
	}
	cur := limn.Cursor{Src: src, Pos: pos}
	if cur.HasPrefix("<>") {
		e.Emit(pos, pos+2, limn.Punctuation)
		return limn.StepResult{End: pos + 2, Action: limn.Swap, Target: valState, OK: true}
	}
	if cur.HasPrefix("</>") {
		e.Emit(pos, pos+3, limn.Punctuation)
		return limn.StepResult{End: pos + 3, Action: limn.Swap, Target: valState, OK: true}
	}
	isClose := false
	if next == '/' {
		isClose = true
		cur.Pos += 2
		e.Emit(pos, pos+2, limn.Punctuation)
	} else {
		cur.Pos++
		e.Emit(pos, pos+1, limn.Punctuation)
	}
	nameStart := cur.Pos
	for cur.Pos < n && (isIdentByte(src[cur.Pos]) || src[cur.Pos] == '.' || src[cur.Pos] == '-') {
		cur.Pos++
	}
	if cur.Pos == nameStart {
		return limn.StepResult{}
	}
	name := src[nameStart:cur.Pos]
	if name[0] >= 'A' && name[0] <= 'Z' {
		e.Emit(nameStart, cur.Pos, limn.Type)
	} else {
		e.Emit(nameStart, cur.Pos, limn.Variable)
	}
	if isClose {
		cur.SkipWhitespace()
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return limn.StepResult{End: cur.Pos + 1, Action: limn.Swap, Target: valState, OK: true}
		}
		return limn.StepResult{End: cur.Pos, Action: limn.Swap, Target: valState, OK: true}
	}

	for cur.Pos < n {
		cur.SkipWhitespace()
		if cur.EOF() {
			return limn.StepResult{End: cur.Pos, Action: limn.Swap, Target: valState, OK: true}
		}
		if cur.HasPrefix("/>") {
			e.Emit(cur.Pos, cur.Pos+2, limn.Punctuation)
			return limn.StepResult{End: cur.Pos + 2, Action: limn.Swap, Target: valState, OK: true}
		}
		if cur.Peek() == '>' {
			e.Emit(cur.Pos, cur.Pos+1, limn.Punctuation)
			return limn.StepResult{End: cur.Pos + 1, Action: limn.Swap, Target: valState, OK: true}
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
			e.EmbedGrammar(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
			continue
		}
		attrStart := cur.Pos
		for cur.Pos < n && (isIdentByte(src[cur.Pos]) || src[cur.Pos] == '-' || src[cur.Pos] == ':') {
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
			e.EmbedGrammar(src, openPos+1, exprEnd, exprLang, limn.Plain)
			if closed {
				e.Emit(exprEnd, cur.Pos, limn.Punctuation)
			}
		}
	}
	return limn.StepResult{End: cur.Pos, Action: limn.Swap, Target: valState, OK: true}
}
