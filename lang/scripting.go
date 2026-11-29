package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
)

var (
	pyOnce, rbOnce, luaOnce, nixOnce sync.Once
	pyGram, rbGram, luaGram, nixGram *limn.Grammar
)

// Python returns the Python grammar.
func Python() *limn.Grammar {
	pyOnce.Do(func() {
		pyGram = buildPythonGrammar()
	})
	return pyGram
}

func buildPythonGrammar() *limn.Grammar {
	words := buildWordTable(
		"and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
		"bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
		"True False None Ellipsis NotImplemented",
		nil,
		false,
	)

	const (
		stPyRoot           limn.StateID = iota // 0
		stPyAfterDot                           // 1
		stPyExpr                               // 2: top-level inside f-string { ... }
		stPyNestedBrace                        // 3: nested { ... } inside f-string
		stPyType                               // 4: syntactic type after 'class' or '->'
		stPyFStrDouble                         // 5: f"..."
		stPyFStrSingle                         // 6: f'...'
		stPyFStrTriDouble                      // 7: f"""..."""
		stPyFStrTriSingle                      // 8: f'''...'''
		stPyRFStrDouble                        // 9: rf"..."
		stPyRFStrSingle                        // 10: rf'...'
		stPyRFStrTriDouble                     // 11: rf"""..."""
		stPyRFStrTriSingle                     // 12: rf'''...'''
	)

	fStrRule := limn.CustomRule("fFrRbBuU", func(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
		n := len(src)
		p := pos
		isF, isR := false, false
		for p < n && p < pos+2 && isPyPrefixByte(src[p]) {
			switch src[p] {
			case 'f', 'F':
				isF = true
			case 'r', 'R':
				isR = true
			}
			p++
		}
		if p >= n || (src[p] != '"' && src[p] != '\'') {
			return limn.StepResult{}
		}
		q := src[p]
		triple := p+2 < n && src[p+1] == q && src[p+2] == q
		bodyStart := p + 1
		closeDelim := src[p : p+1]
		if triple {
			bodyStart = p + 3
			closeDelim = src[p : p+3]
		}
		if !isF {
			if isR {
				end := scanPyRawDelim(src, bodyStart, closeDelim, triple)
				e.Emit(pos, end, limn.String)
				return limn.StepResult{End: end, OK: true}
			}
			end := scanEscapedDelimString(src, pos, bodyStart, closeDelim, triple, true, e)
			return limn.StepResult{End: end, OK: true}
		}
		e.Emit(pos, bodyStart, limn.String)
		var target limn.StateID
		switch {
		case isR && triple && q == '"':
			target = stPyRFStrTriDouble
		case isR && triple:
			target = stPyRFStrTriSingle
		case isR && q == '"':
			target = stPyRFStrDouble
		case isR:
			target = stPyRFStrSingle
		case triple && q == '"':
			target = stPyFStrTriDouble
		case triple:
			target = stPyFStrTriSingle
		case q == '"':
			target = stPyFStrDouble
		default:
			target = stPyFStrSingle
		}
		return limn.StepResult{End: bodyStart, Action: limn.Push, Target: target, OK: true}
	})

	baseRules := []limn.StateRule{
		limn.LineComment("#", true),
		fStrRule,
		limn.TripleQuotedString('"', false, true),
		limn.TripleQuotedString('\'', false, true),
		limn.QuotedString('"', false, false, true),
		limn.QuotedString('\'', false, false, true),
		limn.PrefixIdent('@', "", limn.Variable),
		limn.Literal("->", limn.Operator, limn.Push, stPyType),
		limn.Literal("...", limn.Punctuation, limn.Stay, 0),
		limn.Literal("..", limn.Punctuation, limn.Stay, 0),
		limn.Literal(".", limn.Punctuation, limn.Push, stPyAfterDot),
	}

	exprRules := make([]limn.StateRule, 0, len(baseRules)+2)
	exprRules = append(exprRules,
		limn.Literal("{", limn.Punctuation, limn.Push, stPyNestedBrace),
		limn.Literal("}", limn.Keyword, limn.Pop, 0),
	)
	exprRules = append(exprRules, baseRules...)

	nestedBraceRules := make([]limn.StateRule, 0, len(baseRules)+2)
	nestedBraceRules = append(nestedBraceRules,
		limn.Literal("{", limn.Punctuation, limn.Push, stPyNestedBrace),
		limn.Literal("}", limn.Punctuation, limn.Pop, 0),
	)
	nestedBraceRules = append(nestedBraceRules, baseRules...)

	makeFStrState := func(delim string, multiline, escapes bool) limn.State {
		var rules []limn.StateRule
		rules = append(rules, limn.Literal(delim, limn.String, limn.Pop, 0))
		if !multiline {
			rules = append(rules, limn.Literal("\n", limn.Plain, limn.Pop, 0))
		}
		rules = append(rules,
			limn.Literal("{{", limn.Escape, limn.Stay, 0),
			limn.Literal("}}", limn.Escape, limn.Stay, 0),
			limn.Literal("{", limn.Keyword, limn.Push, stPyExpr),
		)
		if escapes {
			rules = append(rules, limn.EscapeRule(limn.Escape))
		}
		return limn.State{
			Default: limn.String,
			Rules:   rules,
		}
	}

	pyIdentHook := func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
		w := src[start:end]
		kind := wt.Lookup(w)
		if kind == limn.Plain && limn.HasCallParen(src, end) {
			kind = limn.Func
		}
		if kind != limn.Plain {
			e.Emit(start, end, kind)
		}
		if kind == limn.Keyword && w == "class" {
			return end, limn.Push, stPyType
		}
		return end, limn.Stay, 0
	}

	states := []limn.State{
		stPyRoot: {
			Whitespace:    true,
			Numbers:       true,
			LeadingDotNum: true,
			Punct:         true,
			Operators:     true,
			IdentEnabled:  true,
			Words:         &words,
			IdentCalls:    true,
			IdentHook:     pyIdentHook,
			Rules:         baseRules,
		},
		stPyAfterDot: {
			PopOnMiss:    true,
			Whitespace:   true,
			IdentEnabled: true,
			IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
				if limn.HasCallParen(src, end) {
					e.Emit(start, end, limn.Func)
				}
				return end, limn.Pop, 0
			},
		},
		stPyExpr: {
			Whitespace:    true,
			Numbers:       true,
			LeadingDotNum: true,
			Punct:         true,
			Operators:     true,
			IdentEnabled:  true,
			Words:         &words,
			IdentCalls:    true,
			IdentHook:     pyIdentHook,
			Rules:         exprRules,
		},
		stPyNestedBrace: {
			Whitespace:    true,
			Numbers:       true,
			LeadingDotNum: true,
			Punct:         true,
			Operators:     true,
			IdentEnabled:  true,
			Words:         &words,
			IdentCalls:    true,
			IdentHook:     pyIdentHook,
			Rules:         nestedBraceRules,
		},
		stPyType: {
			PopOnMiss:    true,
			Whitespace:   true,
			IdentEnabled: true,
			Words:        &words,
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
		},
		stPyFStrDouble:     makeFStrState(`"`, false, true),
		stPyFStrSingle:     makeFStrState(`'`, false, true),
		stPyFStrTriDouble:  makeFStrState(`"""`, true, true),
		stPyFStrTriSingle:  makeFStrState(`'''`, true, true),
		stPyRFStrDouble:    makeFStrState(`"`, false, false),
		stPyRFStrSingle:    makeFStrState(`'`, false, false),
		stPyRFStrTriDouble: makeFStrState(`"""`, true, false),
		stPyRFStrTriSingle: makeFStrState(`'''`, true, false),
	}

	return limn.NewStateGrammar("py", states, "python", "python3")
}

func isPyPrefixByte(ch byte) bool {
	switch ch {
	case 'f', 'F', 'r', 'R', 'b', 'B', 'u', 'U':
		return true
	}
	return false
}

func scanPyRawDelim(src string, bodyPos int, closeDelim string, multiline bool) int {
	if idx := strings.Index(src[bodyPos:], closeDelim); idx >= 0 {
		end := bodyPos + idx + len(closeDelim)
		if !multiline {
			if nl := strings.IndexByte(src[bodyPos:bodyPos+idx], '\n'); nl >= 0 {
				return bodyPos + nl
			}
		}
		return end
	}
	if !multiline {
		if nl := strings.IndexByte(src[bodyPos:], '\n'); nl >= 0 {
			return bodyPos + nl
		}
	}
	return len(src)
}

// Ruby returns the Ruby grammar.
func Ruby() *limn.Grammar {
	rbOnce.Do(func() {
		rbGram = buildCodeGrammar("rb", codeConfig{
			lineComments:      []string{"#"},
			todo:              true,
			quotes:            "\"'",
			multiLineQuotes:   "\"'",
			rawQuotes:         "'",
			escapes:           true,
			interp:            interpHashBrace,
			interpQuotes:      "\"",
			extraIdent:        "?!",
			keywords:          "BEGIN END alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor include extend prepend raise",
			constants:         "true false nil self __FILE__ __LINE__ __ENCODING__",
			typeIntroKeywords: "class module",
			extraRules: []limn.StateRule{
				limn.CustomRule("=:", tryRubyCustom),
				limn.PrefixIdent('$', "?!", limn.Variable),
				limn.PrefixIdent('@', "?!", limn.Variable),
			},
		}, "ruby")
	})
	return rbGram
}

func tryRubyCustom(src string, pos int, lineStart bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if lineStart && strings.HasPrefix(src[pos:], "=begin") {
		end := pos + 6
		if idx := strings.Index(src[end:], "\n=end"); idx >= 0 {
			end += idx + 5
			if nl := strings.IndexByte(src[end:], '\n'); nl >= 0 {
				end += nl
			} else {
				end = n
			}
		} else {
			end = n
		}
		e.Emit(pos, end, limn.Comment)
		return limn.StepResult{End: end, OK: true}
	}
	if src[pos] == ':' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		if pos > 0 && isIdentByte(src[pos-1]) {
			return limn.StepResult{}
		}
		if src[pos+1] == ':' {
			return limn.StepResult{}
		}
		end := pos + 2
		for end < n && (isIdentByte(src[end]) || src[end] == '?' || src[end] == '!') {
			end++
		}
		e.Emit(pos, end, limn.Constant)
		return limn.StepResult{End: end, OK: true}
	}
	return limn.StepResult{}
}

// Lua returns the Lua grammar.
func Lua() *limn.Grammar {
	luaOnce.Do(func() {
		luaGram = buildCodeGrammar("lua", codeConfig{
			lineComments: []string{"--"},
			todo:         true,
			quotes:       "\"'",
			escapes:      true,
			keywords:     "and break do else elseif end for function goto if in local not or repeat return then until while",
			constants:    "true false nil",
			extraRules: []limn.StateRule{
				limn.CustomRule("-[", tryLuaCustom),
			},
		})
	})
	return luaGram
}

func tryLuaCustom(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	if strings.HasPrefix(src[pos:], "--[") {
		eq := 0
		p := pos + 3
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			limn.EmitCommentWithTodo(src, pos, end, e)
			return limn.StepResult{End: end, OK: true}
		}
	}
	if src[pos] == '[' {
		eq := 0
		p := pos + 1
		for p < len(src) && src[p] == '=' {
			eq++
			p++
		}
		if p < len(src) && src[p] == '[' {
			end := scanLuaLongBracket(src, p+1, eq)
			e.Emit(pos, end, limn.String)
			return limn.StepResult{End: end, OK: true}
		}
	}
	return limn.StepResult{}
}

func scanLuaLongBracket(src string, bodyStart, eq int) int {
	closeSeq := "]" + strings.Repeat("=", eq) + "]"
	if idx := strings.Index(src[bodyStart:], closeSeq); idx >= 0 {
		return bodyStart + idx + len(closeSeq)
	}
	return len(src)
}

// Nix returns the Nix expression grammar.
func Nix() *limn.Grammar {
	nixOnce.Do(func() {
		nixGram = buildCodeGrammar("nix", codeConfig{
			lineComments:    []string{"#"},
			blockOpen:       "/*",
			blockClose:      "*/",
			todo:            true,
			quotes:          "\"",
			multiLineQuotes: "\"",
			escapes:         true,
			interp:          interpDollarBrace,
			extraIdent:      "-'",
			keywords:        "assert else if import in inherit let or rec then with",
			constants:       "true false null",
			extraRules: []limn.StateRule{
				limn.CustomRule("'<./", tryNixCustom),
			},
		})
	})
	return nixGram
}

func tryNixCustom(src string, pos int, _ bool, e *limn.Emitter) limn.StepResult {
	n := len(src)
	if src[pos] == '\'' && pos+1 < n && src[pos+1] == '\'' {
		i := pos + 2
		segStart := pos
		for i < n {
			if src[i] == '\'' && i+1 < n && src[i+1] == '\'' {
				if i+2 < n && (src[i+2] == '\'' || src[i+2] == '$') {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					e.Emit(i, i+3, limn.Escape)
					i += 3
					segStart = i
					continue
				}
				if i+2 < n && src[i+2] == '\\' {
					if i > segStart {
						e.Emit(segStart, i, limn.String)
					}
					escEnd := i + 4
					if escEnd > n {
						escEnd = n
					}
					e.Emit(i, escEnd, limn.Escape)
					i = escEnd
					segStart = i
					continue
				}
				i += 2
				e.Emit(segStart, i, limn.String)
				return limn.StepResult{End: i, OK: true}
			}
			if src[i] == '$' && i+1 < n && src[i+1] == '{' {
				if i > segStart {
					e.Emit(segStart, i, limn.String)
				}
				e.Emit(i, i+2, limn.Keyword)
				cur := limn.Cursor{Src: src, Pos: i + 2}
				closed := cur.ScanBalanced('{', '}', true)
				exprEnd := cur.Pos
				if closed {
					exprEnd--
				}
				e.EmbedGrammar(src, i+2, exprEnd, Nix(), limn.Plain)
				if closed {
					e.Emit(exprEnd, cur.Pos, limn.Keyword)
				}
				i = cur.Pos
				segStart = i
				continue
			}
			i++
		}
		e.Emit(segStart, n, limn.String)
		return limn.StepResult{End: n, OK: true}
	}

	if src[pos] == '<' && pos+1 < n && isIdentStartByte(src[pos+1]) {
		end := pos + 1
		for end < n && (isIdentByte(src[end]) || src[end] == '-' || src[end] == '.' || src[end] == '/') {
			end++
		}
		if end < n && src[end] == '>' {
			e.Emit(pos, end+1, limn.String)
			return limn.StepResult{End: end + 1, OK: true}
		}
	}

	if ((src[pos] == '.' && pos+1 < n && (src[pos+1] == '/' || (src[pos+1] == '.' && pos+2 < n && src[pos+2] == '/'))) ||
		(src[pos] == '/' && (pos == 0 || src[pos-1] == ' ' || src[pos-1] == '\t' || src[pos-1] == '\n' || src[pos-1] == '=' || src[pos-1] == '[' || src[pos-1] == '('))) &&
		pos+1 < n && src[pos+1] != '*' && src[pos+1] != '/' {
		end := pos + 1
		for end < n && isNixPathByte(src[end]) {
			end++
		}
		if end > pos+1 && strings.IndexByte(src[pos:end], '/') >= 0 {
			e.Emit(pos, end, limn.String)
			return limn.StepResult{End: end, OK: true}
		}
	}

	return limn.StepResult{}
}

func isNixPathByte(c byte) bool {
	return isIdentByte(c) || c == '/' || c == '.' || c == '-' || c == '+'
}
