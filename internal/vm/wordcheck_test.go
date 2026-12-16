package vm

import (
	"testing"

	"github.com/ekesti/limn"
)

func TestWordCheckTrans(t *testing.T) {
	pool := &Pool{
		Masks: []string{
			"az",
			"\"\"",
			"!!",
			"<<",
			"==",
			"??",
		},
		PatCode: string([]byte{
			patOpByte, '"', patOpRet, // 0
			patOpByte, '!', patOpRet, // 3
			patOpByte, '<', patOpRet, // 6
			patOpByte, '=', patOpRet, // 9
			patOpByte, '?', patOpRet, // 12
		}),
	}

	code := []byte{
		10, 5, // 10 rules, 5 modes
		// Rule 0: root opWord (3 checks with trans)
		opWord, 0, 3 << 6, 0, 0, 0,
		wcBeforeTable | wcConsume | wcHasTrans, byte(limn.String), noTable, 1, 0, 0, trPush, 1,
		wcOnTableHit | wcNoSpace | wcHasTrans, byte(limn.Func), noTable, 2, 3, 0, trPush, 2,
		wcOnFallback | wcNoSpace | wcHasTrans, byte(limn.Type), noTable, 3, 6, 0, trPush, 3,
		// Rule 1: `"` -> String, Pop
		opLit, hdrTrans, trPop, 0, byte(limn.String), lfInlineBytes, 1, '"',
		// Rule 2: `!` -> Operator
		opLit, 0, byte(limn.Operator), lfInlineBytes, 1, '!',
		// Rule 3: `>` -> Operator, Pop
		opLit, hdrTrans, trPop, 0, byte(limn.Operator), lfInlineBytes, 1, '>',
		// Rule 4: `<` -> Operator
		opLit, 0, byte(limn.Operator), lfInlineBytes, 1, '<',
		// Rule 5: tagMode opWord -> Property, Pop
		opWord, hdrTrans, trPop, 0, wfHasFallback, 0, 0, noTable, byte(limn.Property),
		// Rule 6: genMode opWord -> Type
		opWord, 0, wfHasFallback, 0, 0, noTable, byte(limn.Type),
		// Rule 7: `@` -> Punct, Push(4)
		opLit, hdrTrans, trPush, 4, byte(limn.Punctuation), lfInlineBytes, 1, '@',
		// Rule 8: demoteMode opWord (check 0: onTableHit Plain demotion w/ trans; check 1: onFallback w/o trans)
		opWord, 0, wfHasFallback | (2 << 6), 0, 0, 0, byte(limn.Variable),
		wcOnTableHit | wcNoSpace | wcHasTrans, byte(limn.Plain), noTable, 4, 9, 0, trPush, 2,
		wcOnFallback | wcNoSpace, byte(limn.Number), noTable, 5, 12, 0,
		// Rule 9: `=` -> Operator, Pop
		opLit, hdrTrans, trPop, 0, byte(limn.Operator), lfInlineBytes, 1, '=',
		// Mode 0 (root): skipSpaces, rules [0, 7]
		mfSkipSpaces, 2, 0, 7,
		// Mode 1 (strBody): defaultKind=String, rules [1]
		mfHasDefaultKind, byte(limn.String), 1, 1,
		// Mode 2 (tagMode): skipSpaces, defaultKind=Comment, rules [2, 5]
		mfSkipSpaces | mfHasDefaultKind, byte(limn.Comment), 2, 2, 5,
		// Mode 3 (genMode): skipSpaces, rules [3, 4, 6]
		mfSkipSpaces, 3, 3, 4, 6,
		// Mode 4 (demoteMode): skipSpaces, rules [8, 9]
		mfSkipSpaces, 2, 8, 9,
	}

	g := BuildGrammar(Spec{
		Name: "wc-trans-test",
		Pool: pool,
		Tables: []WordTableSpec{
			{Groups: []WordGroupSpec{{Kind: limn.Keyword, Words: "if call soft"}}},
		},
		Code: string(code),
	})

	src := `sql"hi" call!x foo<bar> @soft= if`
	toks := limn.Tokenize(src, g, nil)
	want := []struct {
		kind limn.TokenKind
		text string
	}{
		{limn.String, `sql"hi"`},
		{limn.Plain, " "},
		{limn.Func, "call"},
		{limn.Operator, "!"},
		{limn.Property, "x"},
		{limn.Plain, " "},
		{limn.Type, "foo"},
		{limn.Operator, "<"},
		{limn.Type, "bar"},
		{limn.Operator, ">"},
		{limn.Plain, " "},
		{limn.Punctuation, "@"},
		{limn.Variable, "soft"},
		{limn.Operator, "="},
		{limn.Plain, " "},
		{limn.Keyword, "if"},
	}
	if len(toks) != len(want) {
		t.Fatalf("got %d tokens, want %d: %+v", len(toks), len(want), toks)
	}
	for i, w := range want {
		if toks[i].Kind != w.kind || toks[i].Text(src) != w.text {
			t.Errorf("tok[%d] = (%v, %q), want (%v, %q)", i, toks[i].Kind, toks[i].Text(src), w.kind, w.text)
		}
	}
}
