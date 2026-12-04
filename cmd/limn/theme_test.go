package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/theme"
)

func TestResolveThemeJSON(t *testing.T) {
	builtIn, err := resolveTheme("tokyo-night")
	if err != nil || builtIn.Name != theme.TokyoNight.Name {
		t.Fatalf("resolveTheme built-in = (%+v, %v)", builtIn, err)
	}

	dir := t.TempDir()
	path := filepath.Join(dir, "custom.json")
	content := `{
		"name": "my-tokyo",
		"extends": "tokyo-night",
		"bg": "#000000",
		"tokens": {
			"kwd": { "color": "#ff00aa", "bold": true },
			"cmnt": { "color": "#777777", "italic": false },
			"err": { "underline": true }
		}
	}`
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	custom, err := resolveTheme(path)
	if err != nil {
		t.Fatalf("resolveTheme(%q) error: %v", path, err)
	}
	if custom.Name != "my-tokyo" || custom.Bg != "#000000" || custom.Fg != theme.TokyoNight.Fg {
		t.Fatalf("unexpected theme metadata: %+v", custom)
	}
	if custom.Tokens[limn.Keyword] != "#ff00aa" || custom.Tokens[limn.Comment] != "#777777" {
		t.Fatalf("unexpected overridden tokens: %+v", custom.Tokens)
	}
	if custom.Styles[limn.Keyword] != theme.StyleBold || custom.Styles[limn.Comment] != 0 || custom.Styles[limn.Error] != theme.StyleUnderline {
		t.Fatalf("unexpected overridden styles: %+v", custom.Styles)
	}
	if custom.Tokens[limn.String] != theme.TokyoNight.Tokens[limn.String] {
		t.Fatalf("expected inherited string color, got %q", custom.Tokens[limn.String])
	}

	if _, err := parseThemeJSON([]byte(`{"tokens":{"bogus":"#fff"}}`)); err == nil {
		t.Fatalf("expected error on unknown token key")
	}
	if _, err := parseThemeJSON([]byte(`{"extends":"no-such-theme"}`)); err == nil {
		t.Fatalf("expected error on unknown extends")
	}
	if _, err := parseThemeJSON([]byte(`{"scheme":"sepia"}`)); err == nil {
		t.Fatalf("expected error on invalid scheme")
	}
}
