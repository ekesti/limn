package machine_test

import (
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/internal/machine"
)

func TestStateMachine(t *testing.T) {
	const (
		stExpr uint8 = iota
		stVal
		stDot
		stStr
		stTplExpr
	)
	words := limn.NewWordTable(false, limn.WordGroup{Kind: limn.Keyword, Words: "return"})
	g := machine.NewStateGrammar("mini-sm", []machine.State{
		stExpr: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			Operators:    true,
			IdentEnabled: true,
			Words:        &words,
			IdentCalls:   true,
			IdentAction:  machine.Swap,
			IdentTarget:  machine.StateID(stVal),
			NumAction:    machine.Swap,
			NumTarget:    machine.StateID(stVal),
			Rules: []machine.StateRule{
				machine.LiteralSwapPush("`", limn.String, machine.StateID(stVal), machine.StateID(stStr)),
				machine.LiteralSwapPush(".", limn.Punctuation, machine.StateID(stVal), machine.StateID(stDot)),
			},
		},
		stVal: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			PunctAction:  machine.Swap,
			PunctTarget:  machine.StateID(stExpr),
			Operators:    true,
			OperAction:   machine.Swap,
			OperTarget:   machine.StateID(stExpr),
			IdentEnabled: true,
			Words:        &words,
			IdentCalls:   true,
			Rules: []machine.StateRule{
				machine.LiteralSwapPush(".", limn.Punctuation, machine.StateID(stVal), machine.StateID(stDot)),
			},
		},
		stDot: {
			PopOnMiss:    true,
			Whitespace:   true,
			IdentEnabled: true,
			IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, machine.Transition, machine.StateID) {
				e.Emit(start, end, limn.Property)
				return end, machine.Pop, 0
			},
		},
		stStr: {
			Default: limn.String,
			Rules: []machine.StateRule{
				machine.Literal("`", limn.String, machine.Pop, 0),
				machine.Literal("${", limn.Punctuation, machine.Push, machine.StateID(stTplExpr)),
				machine.EscapeRule(limn.Escape),
			},
		},
		stTplExpr: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			Operators:    true,
			IdentEnabled: true,
			Words:        &words,
			Rules: []machine.StateRule{
				machine.Literal("{", limn.Punctuation, machine.Push, machine.StateID(stTplExpr)),
				machine.Literal("}", limn.Punctuation, machine.Pop, 0),
			},
		},
	})

	src := "return obj.return + `hi ${1 + 2}!`;"
	toks := limn.Tokenize(src, g, nil)
	got := map[string]limn.TokenKind{}
	for _, tok := range toks {
		if tok.Kind != limn.Plain {
			got[tok.Text(src)] = tok.Kind
		}
	}
	if got["return"] != limn.Property {
		// Last "return" in map is obj.return; check first and dot-member explicitly.
		t.Errorf("obj.return = %v, want Property", got["return"])
	}
	if toks[0].Text(src) != "return" || toks[0].Kind != limn.Keyword {
		t.Errorf("first token = %q (%v), want return (Keyword)", toks[0].Text(src), toks[0].Kind)
	}
	if got["${"] != limn.Punctuation || got["}"] != limn.Punctuation || got["`hi "] != limn.String {
		t.Errorf("template tokens unexpected: %+v", got)
	}

	buf := make([]limn.Token, 0, 32)
	if a := testing.AllocsPerRun(100, func() {
		buf = limn.TokenizeAppend(buf[:0], src, g, nil)
	}); a != 0 {
		t.Fatalf("StateMachine TokenizeAppend allocs = %v, want 0", a)
	}
	var bytes int
	fn := func(tok limn.Token) { bytes += tok.Len() }
	if a := testing.AllocsPerRun(100, func() {
		bytes = 0
		limn.EachToken(src, g, nil, fn)
	}); a != 0 || bytes != len(src) {
		t.Fatalf("StateMachine EachToken allocs=%v bytes=%d, want allocs=0 bytes=%d", a, bytes, len(src))
	}
}
