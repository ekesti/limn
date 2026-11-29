package theme_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

func TestAllThemes(t *testing.T) {
	names := theme.Names()
	if len(names) != 26 {
		t.Fatalf("len(theme.Names()) = %d, want 26", len(names))
	}
	if !slices.IsSorted(names) {
		t.Fatalf("theme.Names() is not sorted: %v", names)
	}

	for _, name := range names {
		th, ok := theme.ByName(name)
		if !ok {
			t.Fatalf("ByName(%q) returned false", name)
		}
		if th.Name != name {
			t.Errorf("theme.Name = %q, want %q", th.Name, name)
		}
		if th.Scheme != theme.SchemeLight && th.Scheme != theme.SchemeDark {
			t.Errorf("theme %q invalid scheme %q", name, th.Scheme)
		}
		if !strings.HasPrefix(th.Bg, "#") || !strings.HasPrefix(th.Fg, "#") || !strings.HasPrefix(th.Numbers, "#") {
			t.Errorf("theme %q invalid Bg/Fg/Numbers hex colors: %q %q %q", name, th.Bg, th.Fg, th.Numbers)
		}
		for k := limn.TokenKind(1); k < limn.TokenKind(limn.KindCount); k++ {
			col := th.Tokens[k]
			if col == "" {
				t.Errorf("theme %q missing color for kind %s", name, k)
				continue
			}
			if !strings.HasPrefix(col, "#") {
				t.Errorf("theme %q invalid hex color %q for kind %s", name, col, k)
			}
		}
	}

	if _, ok := theme.ByName("TOKYO-NIGHT"); !ok {
		t.Errorf("expected case-insensitive ByName lookup to succeed")
	}
	if th, ok := theme.ByName("undefined-theme"); !ok || th.Name != theme.UndefinedTheme.Name {
		t.Errorf("ByName(\"undefined-theme\") = (%q, %v), want %q", th.Name, ok, theme.UndefinedTheme.Name)
	}
}
