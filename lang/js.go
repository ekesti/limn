package lang

import (
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/internal/machine"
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

const (
	stJSExpr       machine.StateID = iota // 0: expression position (/regex/ and <Tag> allowed)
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

func makeJSIdentHook(valState, exprState machine.StateID, objKey, typed bool) machine.IdentFunc {
	return func(src string, start, end int, words *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
		w := src[start:end]
		if objKey {
			if hasJSPropColon(src, end) {
				return end, machine.Stay, 0
			}
			kwKind := words.Lookup(w)
			if kwKind == limn.Keyword && w == "switch" {
				e.Emit(start, end, limn.Keyword)
				return end, machine.Push, stJSSwitchHead
			}
			if (kwKind == limn.Plain || !isJSControlFlowWithParen(w)) && hasJSCallParen(src, end) {
				e.Emit(start, end, limn.Func)
				return end, machine.Swap, valState
			}
		}

		kind := words.Lookup(w)
		if kind == limn.Keyword {
			e.Emit(start, end, limn.Keyword)
			switch w {
			case "switch":
				return end, machine.Push, stJSSwitchHead
			case "class", "enum", "extends", "implements", "new", "instanceof":
				return end, machine.Push, stJSTypeName
			case "interface", "type", "as", "satisfies":
				if typed {
					return end, machine.Push, stJSTypeName
				}
			}
			if canJSKeywordPrecedeRegex(w) {
				return end, machine.Swap, exprState
			}
			return end, machine.Swap, valState
		}
		if kind == limn.Plain && (hasJSCallParen(src, end) || isJSFuncRHS(src, end)) {
			kind = limn.Func
		}
		if kind != limn.Plain {
			e.Emit(start, end, kind)
		}
		return end, machine.Swap, valState
	}
}

func buildJSGrammar(name, keywords, types string, typed, jsx bool, aliases ...string) *limn.Grammar {
	words := buildWordTable(keywords, types, jsConsts, false)
	var self *limn.Grammar

	commonCommentsAndStrings := func(valState machine.StateID) []machine.StateRule {
		rules := []machine.StateRule{
			machine.LineComment("//", true),
			machine.BlockComment("/*", "*/", false, true),
			machine.QuotedString('"', false, false, true).WithTransition(machine.Swap, valState),
			machine.QuotedString('\'', false, false, true).WithTransition(machine.Swap, valState),
			machine.LiteralSwapPush("`", limn.String, valState, stJSTemplate),
			machine.Literal("...", limn.Punctuation, machine.Stay, 0),
			machine.LiteralSwapPush(".", limn.Punctuation, valState, stJSAfterDot),
		}
		if typed {
			rules = append(rules, machine.PrefixIdent('@', "", limn.Variable))
		}
		return rules
	}

	addExprPrefixRules := func(rules []machine.StateRule, valState machine.StateID) []machine.StateRule {
		rules = append(rules, machine.CustomRule("/", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
			return tryJSSlashRegex(src, pos, valState, e)
		}))
		if jsx {
			rules = append(rules, machine.CustomRule("<", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				return tryJSXTag(src, pos, valState, self, e)
			}))
		}
		return rules
	}

	addValPrefixRules := func(rules []machine.StateRule, valState machine.StateID) []machine.StateRule {
		if jsx {
			rules = append(rules, machine.CustomRule("<", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
				if pos+1 < len(src) && src[pos+1] == '/' {
					return tryJSXTag(src, pos, valState, self, e)
				}
				return machine.StepResult{}
			}))
		}
		return rules
	}

	groupOpenRules := func(valState machine.StateID) []machine.StateRule {
		return []machine.StateRule{
			machine.LiteralSwapPush("(", limn.Punctuation, valState, stJSExpr),
			machine.LiteralSwapPush("[", limn.Punctuation, valState, stJSExpr),
			machine.LiteralSwapPush("{", limn.Punctuation, valState, stJSObjKey),
		}
	}

	operRules := func(exprState, valState machine.StateID) []machine.StateRule {
		return []machine.StateRule{
			machine.Literal("=>", limn.Keyword, machine.Swap, exprState),
			machine.Literal("++", limn.Operator, machine.Swap, valState),
			machine.Literal("--", limn.Operator, machine.Swap, valState),
		}
	}

	makePair := func(exprState, valState machine.StateID, isExpr bool, extraExpr, extraVal, closeRules []machine.StateRule) machine.State {
		var rules []machine.StateRule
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

		return machine.State{
			Whitespace:      true,
			Numbers:         true,
			LeadingDotNum:   true,
			NumAction:       machine.Swap,
			NumTarget:       valState,
			Punct:           true,
			PunctAction:     machine.Swap,
			PunctTarget:     exprState,
			Operators:       true,
			OperAction:      machine.Swap,
			OperTarget:      exprState,
			IdentEnabled:    true,
			Words:           &words,
			ExtraIdentBytes: "$",
			IdentHook:       hook,
			Rules:           rules,
		}
	}

	rootClose := []machine.StateRule{
		machine.Literal(")", limn.Punctuation, machine.Pop, 0),
		machine.Literal("]", limn.Punctuation, machine.Pop, 0),
		machine.Literal("}", limn.Punctuation, machine.Pop, 0),
	}
	objExtra := []machine.StateRule{
		machine.Literal(",", limn.Punctuation, machine.Swap, stJSObjKey),
		machine.Literal(";", limn.Punctuation, machine.Swap, stJSObjKey),
		machine.Literal("}", limn.Punctuation, machine.Pop, 0),
	}
	switchClose := []machine.StateRule{
		machine.Literal("}", limn.Punctuation, machine.Pop, 0),
	}
	tplClose := []machine.StateRule{
		machine.Literal("}", limn.Keyword, machine.Pop, 0),
	}

	states := make([]machine.State, 13)
	states[stJSExpr] = makePair(stJSExpr, stJSVal, true, nil, nil, rootClose)
	states[stJSVal] = makePair(stJSExpr, stJSVal, false, nil, nil, rootClose)

	states[stJSAfterDot] = machine.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		ExtraIdentBytes: "$",
		Rules: []machine.StateRule{
			machine.LineComment("//", true),
			machine.BlockComment("/*", "*/", false, true),
		},
		IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
			if hasJSCallParen(src, end) || isJSFuncRHS(src, end) {
				e.Emit(start, end, limn.Func)
			}
			return end, machine.Pop, 0
		},
	}

	objKeyRules := append([]machine.StateRule{}, commonCommentsAndStrings(stJSObjVal)...)
	objKeyRules = addExprPrefixRules(objKeyRules, stJSObjVal)
	objKeyRules = append(objKeyRules, groupOpenRules(stJSObjVal)...)
	objKeyRules = append(objKeyRules,
		machine.Literal(",", limn.Punctuation, machine.Stay, 0),
		machine.Literal(";", limn.Punctuation, machine.Stay, 0),
		machine.Literal(":", limn.Punctuation, machine.Swap, stJSObjExpr),
		machine.Literal("}", limn.Punctuation, machine.Pop, 0),
	)
	objKeyRules = append(objKeyRules, operRules(stJSObjExpr, stJSObjVal)...)
	states[stJSObjKey] = machine.State{
		Whitespace:      true,
		Numbers:         true,
		LeadingDotNum:   true,
		NumAction:       machine.Swap,
		NumTarget:       stJSObjVal,
		Punct:           true,
		PunctAction:     machine.Swap,
		PunctTarget:     stJSObjExpr,
		Operators:       true,
		OperAction:      machine.Swap,
		OperTarget:      stJSObjExpr,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: "$",
		IdentHook:       makeJSIdentHook(stJSObjVal, stJSObjExpr, true, typed),
		Rules:           objKeyRules,
	}

	states[stJSObjExpr] = makePair(stJSObjExpr, stJSObjVal, true, objExtra, objExtra, nil)
	states[stJSObjVal] = makePair(stJSObjExpr, stJSObjVal, false, objExtra, objExtra, nil)

	states[stJSSwitchHead] = machine.State{
		PopOnMiss:  true,
		Whitespace: true,
		Rules: []machine.StateRule{
			machine.LineComment("//", true),
			machine.BlockComment("/*", "*/", false, true),
			machine.Literal("(", limn.Punctuation, machine.Push, stJSExpr),
			machine.Literal("{", limn.Punctuation, machine.Swap, stJSSwitchExpr),
		},
	}
	states[stJSSwitchExpr] = makePair(stJSSwitchExpr, stJSSwitchVal, true, nil, nil, switchClose)
	states[stJSSwitchVal] = makePair(stJSSwitchExpr, stJSSwitchVal, false, nil, nil, switchClose)

	states[stJSTemplate] = machine.State{
		Default: limn.String,
		Rules: []machine.StateRule{
			machine.Literal("`", limn.String, machine.Pop, 0),
			machine.Literal("${", limn.Keyword, machine.Push, stJSTplExpr),
			machine.EscapeRule(limn.Escape),
		},
	}
	states[stJSTplExpr] = makePair(stJSTplExpr, stJSTplVal, true, nil, nil, tplClose)
	states[stJSTplVal] = makePair(stJSTplExpr, stJSTplVal, false, nil, nil, tplClose)

	states[stJSTypeName] = machine.State{
		PopOnMiss:       true,
		Whitespace:      true,
		IdentEnabled:    true,
		Words:           &words,
		ExtraIdentBytes: "$",
		IdentHook: func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
			w := src[start:end]
			switch wt.Lookup(w) {
			case limn.Keyword:
				e.Emit(start, end, limn.Keyword)
			case limn.Constant:
				e.Emit(start, end, limn.Constant)
			default:
				e.Emit(start, end, limn.Type)
			}
			return end, machine.Pop, 0
		},
	}

	self = machine.NewStateGrammar(name, states, aliases...)
	return self
}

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
