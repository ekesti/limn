package lang

import (
	"strings"
	"sync"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/cursor"
	"github.com/ekesti/limn/internal/machine"
)

var (
	pyOnce sync.Once
	pyGram *limn.Grammar
)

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

func buildPythonGrammar() *limn.Grammar {
	words := buildWordTable(
		"and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
		"bool bytearray bytes complex dict float frozenset int list memoryview object range set slice str tuple type",
		"True False None Ellipsis NotImplemented",
		false,
	)

	const (
		stPyRoot           machine.StateID = iota // 0
		stPyAfterDot                              // 1
		stPyExpr                                  // 2: top-level inside f-string { ... }
		stPyNestedBrace                           // 3: nested { ... } inside f-string
		stPyType                                  // 4: syntactic type after 'class' or '->'
		stPyFStrDouble                            // 5: f"..."
		stPyFStrSingle                            // 6: f'...'
		stPyFStrTriDouble                         // 7: f"""..."""
		stPyFStrTriSingle                         // 8: f'''...'''
		stPyRFStrDouble                           // 9: rf"..."
		stPyRFStrSingle                           // 10: rf'...'
		stPyRFStrTriDouble                        // 11: rf"""..."""
		stPyRFStrTriSingle                        // 12: rf'''...'''
	)

	fStrRule := machine.CustomRule("fFrRbBuU", func(src string, pos int, _ bool, e *limn.Emitter) machine.StepResult {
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
			return machine.StepResult{}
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
				return machine.StepResult{End: end, OK: true}
			}
			end := scanEscapedDelimString(src, pos, bodyStart, closeDelim, triple, true, e)
			return machine.StepResult{End: end, OK: true}
		}
		e.Emit(pos, bodyStart, limn.String)
		var target machine.StateID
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
		return machine.StepResult{End: bodyStart, Action: machine.Push, Target: target, OK: true}
	})

	baseRules := []machine.StateRule{
		machine.LineComment("#", true),
		fStrRule,
		machine.TripleQuotedString('"', false, true),
		machine.TripleQuotedString('\'', false, true),
		machine.QuotedString('"', false, false, true),
		machine.QuotedString('\'', false, false, true),
		machine.PrefixIdent('@', "", limn.Variable),
		machine.Literal("->", limn.Operator, machine.Push, stPyType),
		machine.Literal("...", limn.Punctuation, machine.Stay, 0),
		machine.Literal("..", limn.Punctuation, machine.Stay, 0),
		machine.Literal(".", limn.Punctuation, machine.Push, stPyAfterDot),
	}

	exprRules := make([]machine.StateRule, 0, len(baseRules)+2)
	exprRules = append(exprRules,
		machine.Literal("{", limn.Punctuation, machine.Push, stPyNestedBrace),
		machine.Literal("}", limn.Keyword, machine.Pop, 0),
	)
	exprRules = append(exprRules, baseRules...)

	nestedBraceRules := make([]machine.StateRule, 0, len(baseRules)+2)
	nestedBraceRules = append(nestedBraceRules,
		machine.Literal("{", limn.Punctuation, machine.Push, stPyNestedBrace),
		machine.Literal("}", limn.Punctuation, machine.Pop, 0),
	)
	nestedBraceRules = append(nestedBraceRules, baseRules...)

	makeFStrState := func(delim string, multiline, escapes bool) machine.State {
		var rules []machine.StateRule
		rules = append(rules, machine.Literal(delim, limn.String, machine.Pop, 0))
		if !multiline {
			rules = append(rules, machine.Literal("\n", limn.Plain, machine.Pop, 0))
		}
		rules = append(rules,
			machine.Literal("{{", limn.Escape, machine.Stay, 0),
			machine.Literal("}}", limn.Escape, machine.Stay, 0),
			machine.Literal("{", limn.Keyword, machine.Push, stPyExpr),
		)
		if escapes {
			rules = append(rules, machine.EscapeRule(limn.Escape))
		}
		return machine.State{
			Default: limn.String,
			Rules:   rules,
		}
	}

	pyIdentHook := func(src string, start, end int, wt *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
		w := src[start:end]
		kind := wt.Lookup(w)
		if kind == limn.Plain && cursor.HasCallParen(src, end) {
			kind = limn.Func
		}
		if kind != limn.Plain {
			e.Emit(start, end, kind)
		}
		if kind == limn.Keyword && w == "class" {
			return end, machine.Push, stPyType
		}
		return end, machine.Stay, 0
	}

	states := []machine.State{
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
			IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
				if cursor.HasCallParen(src, end) {
					e.Emit(start, end, limn.Func)
				}
				return end, machine.Pop, 0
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

	return machine.NewStateGrammar("py", states, "python", "python3")
}

// Python returns the Python grammar.
func Python() *limn.Grammar {
	pyOnce.Do(func() {
		pyGram = buildPythonGrammar()
	})
	return pyGram
}
