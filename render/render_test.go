package render_test

import (
	"bytes"
	"strings"
	"testing"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

func TestHTMLRendering(t *testing.T) {
	reg := lang.All()
	src := "package main\n// <script>&\"\nfunc main() {}\n"

	// Inline theme with line numbers.
	html := render.HTML(reg, src, render.HTMLOptions{
		Lang:  "go",
		Theme: &theme.TokyoNight,
	})
	for _, want := range []string{
		`class="limn limn-lang-go limn-multiline"`,
		`data-lang="go"`,
		`limn-numbers`,
		`<div>1</div><div>2</div><div>3</div><div>4</div>`,
		`&lt;script&gt;&amp;"`,
		`font-style:italic`,
		`color:#bb9af7`,
	} {
		if !strings.Contains(html, want) {
			t.Errorf("HTML missing %q\ngot:\n%s", want, html)
		}
	}

	// Pre-tokenized rendering matches full HTML rendering.
	toks := reg.Tokenize(src, "go")
	if got := render.HTMLTokens(src, toks, render.HTMLOptions{Lang: "go", Theme: &theme.TokyoNight}); got != html {
		t.Errorf("HTMLTokens mismatch")
	}

	// Classes mode must emit zero style attributes.
	clsHTML := render.HTML(reg, "const x = 1\nlet y = 2", render.HTMLOptions{
		Lang:        "js",
		Classes:     true,
		ClassPrefix: "sh",
	})
	if strings.Contains(clsHTML, "style=") {
		t.Errorf("classes mode should not emit style=: %s", clsHTML)
	}
	if !strings.Contains(clsHTML, `class="sh sh-lang-js sh-multiline"`) || !strings.Contains(clsHTML, `class="sh-kwd"`) {
		t.Errorf("unexpected class output: %s", clsHTML)
	}

	// Inline mode without line numbers.
	inlineHTML := render.HTML(reg, "x := 1", render.HTMLOptions{
		Lang:            "go",
		Theme:           &theme.Dark,
		Inline:          true,
		HideLineNumbers: true,
	})
	if !strings.HasPrefix(inlineHTML, "<code ") || !strings.Contains(inlineHTML, "background:#1a1a1c") {
		t.Errorf("unexpected inline HTML: %s", inlineHTML)
	}

	var buf bytes.Buffer
	if err := render.WriteHTML(&buf, reg, "const x = 1", render.HTMLOptions{Lang: "js", Theme: &theme.Dark}); err != nil {
		t.Fatalf("WriteHTML error: %v", err)
	}
	if !strings.Contains(buf.String(), "const") {
		t.Fatalf("unexpected WriteHTML output: %s", buf.String())
	}
}

func TestANSIRendering(t *testing.T) {
	reg := lang.All()
	src := `const x = 42`

	ansi := render.ANSI(reg, src, "js", &theme.TokyoNight)
	if !strings.Contains(ansi, "\x1b[38;2;") || !strings.Contains(ansi, "\x1b[0m") {
		t.Fatalf("expected 24-bit ANSI escape sequences, got %q", ansi)
	}

	toks := reg.Tokenize(src, "js")
	if got := render.ANSITokens(src, toks, &theme.TokyoNight); got != ansi {
		t.Fatalf("ANSITokens mismatch")
	}

	// Short hex #rgb works too.
	shortAnsi := render.ANSI(reg, src, "js", &theme.Default)
	if !strings.Contains(shortAnsi, "\x1b[38;2;238;17;102mconst\x1b[0m") {
		t.Fatalf("unexpected short hex ANSI: %q", shortAnsi)
	}

	// Non-hex theme leaves tokens uncolored without broken escapes.
	plainAnsi := render.ANSI(reg, src, "js", &theme.Theme{
		Tokens: theme.Palette{limn.Keyword: "invalid"},
	})
	if plainAnsi != src {
		t.Fatalf("expected uncolored output for non-hex theme, got %q", plainAnsi)
	}

	// Unused limn import check when using Tokenize directly.
	_ = limn.Plain
}

func TestCSS(t *testing.T) {
	css := render.CSS(&theme.TokyoNight, "")
	for _, want := range []string{
		".limn { color-scheme: dark; background: #1a1b26; color: #a9b1d6; }",
		".limn-numbers { color: #51597d; }",
		".limn-kwd { color: #bb9af7; }",
		".limn-cmnt { color: #51597d; font-style: italic; }",
	} {
		if !strings.Contains(css, want) {
			t.Errorf("CSS missing %q\ngot:\n%s", want, css)
		}
	}

	custom := render.CSS(&theme.GithubLight, "sh")
	for _, want := range []string{
		".sh { color-scheme: light; background: #ffffff; color: #1f2328; }",
		".sh-kwd { color: #cf222e; }",
	} {
		if !strings.Contains(custom, want) {
			t.Errorf("custom prefix CSS missing %q\ngot:\n%s", want, custom)
		}
	}
}

func TestCSSVars(t *testing.T) {
	vars := render.CSSVars(&theme.TokyoNight, "")
	for _, want := range []string{
		"--limn-bg: #1a1b26;",
		"--limn-fg: #a9b1d6;",
		"--limn-numbers: #51597d;",
		"--limn-kwd: #bb9af7;",
		"--limn-cmnt: #51597d;",
	} {
		if !strings.Contains(vars, want) {
			t.Errorf("CSSVars missing %q\ngot:\n%s", want, vars)
		}
	}
	if strings.Contains(vars, "color-scheme") || strings.Contains(vars, "{") {
		t.Errorf("CSSVars should only emit custom property declarations, got:\n%s", vars)
	}

	custom := render.CSSVars(&theme.GithubLight, "sh")
	for _, want := range []string{
		"--sh-bg: #ffffff;",
		"--sh-kwd: #cf222e;",
	} {
		if !strings.Contains(custom, want) {
			t.Errorf("custom prefix CSSVars missing %q\ngot:\n%s", want, custom)
		}
	}
}

func BenchmarkHTML(b *testing.B) {
	reg := lang.All()
	src := strings.Repeat("package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n", 20)
	b.SetBytes(int64(len(src)))
	b.ReportAllocs()
	for b.Loop() {
		_ = render.HTML(reg, src, render.HTMLOptions{
			Lang:  "go",
			Theme: &theme.TokyoNight,
		})
	}
}

func BenchmarkANSI(b *testing.B) {
	reg := lang.All()
	src := strings.Repeat("package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n", 20)
	b.SetBytes(int64(len(src)))
	b.ReportAllocs()
	for b.Loop() {
		_ = render.ANSI(reg, src, "go", &theme.TokyoNight)
	}
}
