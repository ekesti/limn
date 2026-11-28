package limn_test

import (
	"strings"
	"testing"
	"unsafe"

	"github.com/ekesti/limn"
)

func TestTokenSize(t *testing.T) {
	if got := unsafe.Sizeof(limn.Token{}); got != 12 {
		t.Fatalf("unsafe.Sizeof(Token{}) = %d, want 12", got)
	}
}

func TestWordTable(t *testing.T) {
	wt := limn.NewWordTable(false,
		limn.WordGroup{Kind: limn.Keyword, Words: "func var const return if else"},
		limn.WordGroup{Kind: limn.Type, Words: "int string bool"},
		limn.WordGroup{Kind: limn.Constant, Words: "true false nil"},
	)

	cases := []struct {
		word string
		want limn.TokenKind
	}{
		{"func", limn.Keyword},
		{"return", limn.Keyword},
		{"string", limn.Type},
		{"nil", limn.Constant},
		{"FUNC", limn.Plain},
		{"unknownIdentifier", limn.Plain},
		{"a", limn.Plain},
		{"", limn.Plain},
	}
	for _, tc := range cases {
		if got := wt.Lookup(tc.word); got != tc.want {
			t.Errorf("Lookup(%q) = %v, want %v", tc.word, got, tc.want)
		}
	}

	folded := limn.NewWordTable(true,
		limn.WordGroup{Kind: limn.Keyword, Words: "SELECT FROM WHERE"},
		limn.WordGroup{Kind: limn.Constant, Words: "NULL TRUE"},
	)
	for _, w := range []string{"select", "SELECT", "SeLeCt", "from", "where"} {
		if got := folded.Lookup(w); got != limn.Keyword {
			t.Errorf("folded.Lookup(%q) = %v, want Keyword", w, got)
		}
	}
	if got := folded.Lookup("null"); got != limn.Constant {
		t.Errorf("folded.Lookup(\"null\") = %v, want Constant", got)
	}

	allocs := testing.AllocsPerRun(100, func() {
		_ = wt.Lookup("func")
		_ = wt.Lookup("notakeyword")
		_ = folded.Lookup("SeLeCt")
	})
	if allocs != 0 {
		t.Fatalf("WordTable.Lookup allocs = %v, want 0", allocs)
	}
}

func TestEnginePartitionCoalesceAndSplitLines(t *testing.T) {
	g := limn.NewGrammar("demo", func(src string, e *limn.Emitter) {
		// Intentionally emit adjacent same-kind tokens, out-of-order overlap, and gaps.
		e.Emit(0, 2, limn.Keyword)
		e.Emit(2, 4, limn.Keyword) // should coalesce with [0,2)
		e.Emit(3, 5, limn.Type)    // overlaps [0,4), clipped to [4,5)
		// gap [5, 8)
		e.Emit(8, 16, limn.Comment) // spans a newline
	})

	src := "abCD\n   x\nyz!"
	toks := limn.Tokenize(src, g, nil)
	if len(toks) != 4 {
		t.Fatalf("len(toks) = %d, want 4: %+v", len(toks), toks)
	}
	if toks[0] != (limn.Token{Start: 0, End: 4, Kind: limn.Keyword}) {
		t.Errorf("toks[0] = %+v", toks[0])
	}
	if toks[1] != (limn.Token{Start: 4, End: 5, Kind: limn.Type}) {
		t.Errorf("toks[1] = %+v", toks[1])
	}
	if toks[2] != (limn.Token{Start: 5, End: 8, Kind: limn.Plain}) {
		t.Errorf("toks[2] = %+v", toks[2])
	}

	var rebuilt strings.Builder
	for i, tok := range toks {
		if i > 0 && toks[i-1].End != tok.Start {
			t.Fatalf("non-contiguous tokens at %d: prev=%+v cur=%+v", i, toks[i-1], tok)
		}
		rebuilt.WriteString(tok.Text(src))
	}
	if rebuilt.String() != src {
		t.Fatalf("rebuilt %q != %q", rebuilt.String(), src)
	}

	lines := limn.SplitLines(src, toks)
	if len(lines) != 3 {
		t.Fatalf("len(lines) = %d, want 3", len(lines))
	}
	if lines[0][0].Text(src) != "abCD" {
		t.Errorf("line 0 = %q", lines[0][0].Text(src))
	}
	if lines[2][0].Text(src) != "yz!" {
		t.Errorf("line 2 = %q", lines[2][0].Text(src))
	}

	// Tokens iterator early exit.
	count := 0
	for range limn.Tokens(src, g, nil) {
		count++
		if count == 2 {
			break
		}
	}
	if count != 2 {
		t.Fatalf("early stop count = %d, want 2", count)
	}

	// TokenizeAppend with pre-sized buffer must perform 0 heap allocations.
	buf := make([]limn.Token, 0, 16)
	allocs := testing.AllocsPerRun(100, func() {
		buf = limn.TokenizeAppend(buf[:0], src, g, nil)
	})
	if allocs != 0 {
		t.Fatalf("TokenizeAppend allocs = %v, want 0", allocs)
	}

	// EachToken with non-escaping sink must also perform 0 heap allocations.
	var totalBytes int
	fn := func(tok limn.Token) {
		totalBytes += tok.Len()
	}
	eachAllocs := testing.AllocsPerRun(100, func() {
		totalBytes = 0
		limn.EachToken(src, g, nil, fn)
	})
	if totalBytes != len(src) {
		t.Fatalf("totalBytes = %d, want %d", totalBytes, len(src))
	}
	if eachAllocs != 0 {
		t.Fatalf("EachToken allocs = %v, want 0", eachAllocs)
	}
}

func TestRegistryImmutableAndWith(t *testing.T) {
	a := limn.NewGrammar("alpha", func(src string, e *limn.Emitter) {
		e.Emit(0, len(src), limn.Keyword)
	}, "a")
	b := limn.NewGrammar("beta", func(src string, e *limn.Emitter) {
		e.Emit(0, len(src), limn.String)
	})
	a2 := limn.NewGrammar("alpha", func(src string, e *limn.Emitter) {
		e.Emit(0, len(src), limn.Comment)
	}, "a")

	r1 := limn.NewRegistry(a)
	r2 := r1.With(b, a2)

	if r1.Lookup("A") != a || r1.Lookup("beta") != nil {
		t.Fatalf("r1 mutated unexpectedly")
	}
	if r2.Lookup("alpha") != a2 || r2.Lookup("BETA") != b {
		t.Fatalf("r2 lookup failed")
	}
	names := r2.Names()
	if len(names) != 2 || names[0] != "alpha" || names[1] != "beta" {
		t.Fatalf("r2.Names() = %v", names)
	}
}

func TestRuleSetMatchers(t *testing.T) {
	mini := limn.NewRuleGrammar("mini", []limn.Rule{
		{Match: limn.Delimited("/*", "*/", true), Kind: limn.Comment},
		{Match: limn.Quoted('"', false, false), Kind: limn.String},
		{Match: limn.NotAfter('.', limn.Regex(`\b(let|return)\b`)), Kind: limn.Keyword},
		{Match: limn.RegexGroup(`([a-zA-Z_]\w*)\s*\(`, 1), Kind: limn.Func},
		{Match: limn.NotBefore('!', limn.Regex(`\b[0-9]+\b`)), Kind: limn.Number},
		{Match: limn.NestedDelimited("{", "}", true), Kind: limn.Punctuation},
	})
	reg := limn.NewRegistry(mini)

	src := `let x = foo(10, obj.let) /* ok */ "hi" 42! {a}`
	toks := reg.Tokenize(src, "mini")

	found := map[string]limn.TokenKind{}
	for _, tok := range toks {
		if tok.Kind != limn.Plain {
			found[tok.Text(src)] = tok.Kind
		}
	}
	if found["let"] != limn.Keyword {
		t.Errorf("expected first 'let' as Keyword, got %v", found["let"])
	}
	if found["foo"] != limn.Func {
		t.Errorf("expected 'foo' as Func, got %v", found["foo"])
	}
	if found["10"] != limn.Number {
		t.Errorf("expected '10' as Number, got %v", found["10"])
	}
	if _, has42 := found["42"]; has42 {
		t.Errorf("expected '42' before '!' to be skipped by NotBefore")
	}
	if found["/* ok */"] != limn.Comment {
		t.Errorf("expected comment, got %v", found["/* ok */"])
	}
	if found[`"hi"`] != limn.String {
		t.Errorf("expected string, got %v", found[`"hi"`])
	}
}

func TestStateMachine(t *testing.T) {
	const (
		stExpr uint8 = iota
		stVal
		stDot
		stStr
		stTplExpr
	)
	words := limn.NewWordTable(false, limn.WordGroup{Kind: limn.Keyword, Words: "return"})
	g := limn.NewStateGrammar("mini-sm", []limn.State{
		stExpr: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			Operators:    true,
			IdentEnabled: true,
			Words:        &words,
			IdentCalls:   true,
			IdentAction:  limn.Swap,
			IdentTarget:  limn.StateID(stVal),
			NumAction:    limn.Swap,
			NumTarget:    limn.StateID(stVal),
			Rules: []limn.StateRule{
				limn.LiteralSwapPush("`", limn.String, limn.StateID(stVal), limn.StateID(stStr)),
				limn.LiteralSwapPush(".", limn.Punctuation, limn.StateID(stVal), limn.StateID(stDot)),
			},
		},
		stVal: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			PunctAction:  limn.Swap,
			PunctTarget:  limn.StateID(stExpr),
			Operators:    true,
			OperAction:   limn.Swap,
			OperTarget:   limn.StateID(stExpr),
			IdentEnabled: true,
			Words:        &words,
			IdentCalls:   true,
			Rules: []limn.StateRule{
				limn.LiteralSwapPush(".", limn.Punctuation, limn.StateID(stVal), limn.StateID(stDot)),
			},
		},
		stDot: {
			PopOnMiss:    true,
			Whitespace:   true,
			IdentEnabled: true,
			IdentHook: func(src string, start, end int, _ *limn.WordTable, e *limn.Emitter) (int, limn.Transition, limn.StateID) {
				e.Emit(start, end, limn.Property)
				return end, limn.Pop, 0
			},
		},
		stStr: {
			Default: limn.String,
			Rules: []limn.StateRule{
				limn.Literal("`", limn.String, limn.Pop, 0),
				limn.Literal("${", limn.Punctuation, limn.Push, limn.StateID(stTplExpr)),
				limn.EscapeRule(limn.Escape),
			},
		},
		stTplExpr: {
			Whitespace:   true,
			Numbers:      true,
			Punct:        true,
			Operators:    true,
			IdentEnabled: true,
			Words:        &words,
			Rules: []limn.StateRule{
				limn.Literal("{", limn.Punctuation, limn.Push, limn.StateID(stTplExpr)),
				limn.Literal("}", limn.Punctuation, limn.Pop, 0),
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

func BenchmarkWordTableLookup(b *testing.B) {
	wt := limn.NewWordTable(false,
		limn.WordGroup{Kind: limn.Keyword, Words: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var"},
		limn.WordGroup{Kind: limn.Type, Words: "any bool byte comparable error float64 int int64 rune string uint uint64 uintptr"},
		limn.WordGroup{Kind: limn.Constant, Words: "true false nil iota"},
	)
	words := []string{"func", "return", "myVariable", "err", "string", "anotherIdent", "if", "value"}
	b.ReportAllocs()
	for b.Loop() {
		for _, w := range words {
			_ = wt.Lookup(w)
		}
	}
}
