package vm

import (
	"testing"

	"github.com/ekesti/limn"
)

func TestWordTable(t *testing.T) {
	wt := newWordTable(false,
		WordGroupSpec{Kind: limn.Keyword, Words: "func var const return if else"},
		WordGroupSpec{Kind: limn.Type, Words: "int string bool"},
		WordGroupSpec{Kind: limn.Constant, Words: "true false nil"},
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
		if got := wt.lookup(tc.word); got != tc.want {
			t.Errorf("lookup(%q) = %v, want %v", tc.word, got, tc.want)
		}
	}

	folded := newWordTable(true,
		WordGroupSpec{Kind: limn.Keyword, Words: "SELECT FROM WHERE"},
		WordGroupSpec{Kind: limn.Constant, Words: "NULL TRUE"},
	)
	for _, w := range []string{"select", "SELECT", "SeLeCt", "from", "where"} {
		if got := folded.lookup(w); got != limn.Keyword {
			t.Errorf("folded.lookup(%q) = %v, want Keyword", w, got)
		}
	}
	if got := folded.lookup("null"); got != limn.Constant {
		t.Errorf("folded.lookup(\"null\") = %v, want Constant", got)
	}

	allocs := testing.AllocsPerRun(100, func() {
		_ = wt.lookup("func")
		_ = wt.lookup("notakeyword")
		_ = folded.lookup("SeLeCt")
	})
	if allocs != 0 {
		t.Fatalf("wordTable.lookup allocs = %v, want 0", allocs)
	}
}
