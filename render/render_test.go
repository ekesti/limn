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

	// Semantic <pre><code> with line numbers.
	numbered := render.NewHTML(render.HTMLOptions{
		Theme:       &theme.TokyoNight,
		LineNumbers: true,
	})
	html := numbered.Highlight(reg, src, "go")
	for _, want := range []string{
		`<pre class="limn limn-lang-go limn-numbered" data-lang="go"`,
		`<span class="limn-numbers" aria-hidden="true"`,
		`>1` + "\n2\n3\n4</span><code>",
		`&lt;script&gt;&amp;"`,
		`font-style:italic`,
		`color:#bb9af7`,
		`</code></pre>`,
	} {
		if !strings.Contains(html, want) {
			t.Errorf("HTML missing %q\ngot:\n%s", want, html)
		}
	}

	// Pre-tokenized rendering matches Highlight when wrapper is None.
	bare := render.NewHTML(render.HTMLOptions{
		Theme:   &theme.TokyoNight,
		Wrapper: render.WrapperNone,
	})
	toks := reg.Tokenize(src, "go")
	if got, want := bare.Render(src, toks), bare.Highlight(reg, src, "go"); got != want {
		t.Errorf("Render vs Highlight mismatch:\ngot:\n%s\nwant:\n%s", got, want)
	}
	if strings.Contains(bare.Render(src, toks), "<pre") || strings.Contains(bare.Render(src, toks), "<code") {
		t.Errorf("WrapperNone should not emit outer wrapper: %s", bare.Render(src, toks))
	}

	// Classes mode must emit zero style attributes.
	cls := render.NewHTML(render.HTMLOptions{
		Classes:     true,
		ClassPrefix: "sh",
		LineNumbers: true,
	})
	clsHTML := cls.Highlight(reg, "const x = 1\nlet y = 2", "js")
	if strings.Contains(clsHTML, "style=") {
		t.Errorf("classes mode should not emit style=: %s", clsHTML)
	}
	if !strings.Contains(clsHTML, `<pre class="sh sh-lang-js sh-numbered" data-lang="js">`) || !strings.Contains(clsHTML, `class="sh-kwd"`) {
		t.Errorf("unexpected class output: %s", clsHTML)
	}

	// Inline code wrapper.
	inline := render.NewHTML(render.HTMLOptions{
		Theme:   &theme.Dark,
		Wrapper: render.WrapperCode,
	})
	inlineHTML := inline.Highlight(reg, "x := 1", "go")
	if !strings.HasPrefix(inlineHTML, "<code ") || !strings.HasSuffix(inlineHTML, "</code>") || !strings.Contains(inlineHTML, "background:#1a1a1c") {
		t.Errorf("unexpected inline HTML: %s", inlineHTML)
	}

	var buf bytes.Buffer
	w := render.NewHTML(render.HTMLOptions{Theme: &theme.Dark})
	if err := w.WriteHighlight(&buf, reg, "const x = 1", "js"); err != nil {
		t.Fatalf("WriteHighlight error: %v", err)
	}
	if !strings.Contains(buf.String(), "const") {
		t.Fatalf("unexpected WriteHighlight output: %s", buf.String())
	}
}

func TestANSIRendering(t *testing.T) {
	reg := lang.All()
	src := `const x = 42 // note`

	r := render.NewANSI(render.ANSIOptions{Theme: &theme.TokyoNight})
	ansi := r.Highlight(reg, src, "js")
	if !strings.Contains(ansi, "\x1b[38;2;") || !strings.Contains(ansi, "\x1b[0m") {
		t.Fatalf("expected 24-bit ANSI escape sequences, got %q", ansi)
	}

	toks := reg.Tokenize(src, "js")
	if got := r.Render(src, toks); got != ansi {
		t.Fatalf("Render mismatch")
	}

	// Italic comments option.
	italic := render.NewANSI(render.ANSIOptions{Theme: &theme.TokyoNight, ItalicComments: true})
	if got := italic.Highlight(reg, src, "js"); !strings.Contains(got, "\x1b[3;38;2;81;89;125m// note\x1b[0m") {
		t.Fatalf("expected italic comment sequence, got %q", got)
	}

	// Short hex #rgb works too.
	short := render.NewANSI(render.ANSIOptions{
		Theme: &theme.Theme{Tokens: theme.Palette{limn.Keyword: "#e16"}},
	})
	if got := short.Highlight(reg, "const x = 42", "js"); !strings.Contains(got, "\x1b[38;2;238;17;102mconst\x1b[0m") {
		t.Fatalf("unexpected short hex ANSI: %q", got)
	}

	// Non-hex theme leaves tokens uncolored without broken escapes.
	plain := render.NewANSI(render.ANSIOptions{
		Theme: &theme.Theme{Tokens: theme.Palette{limn.Keyword: "invalid"}},
	})
	if got := plain.Highlight(reg, "const x = 42", "js"); got != "const x = 42" {
		t.Fatalf("expected uncolored output for non-hex theme, got %q", got)
	}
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
	r := render.NewHTML(render.HTMLOptions{Theme: &theme.TokyoNight})
	src := strings.Repeat("package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n", 20)
	b.SetBytes(int64(len(src)))
	b.ReportAllocs()
	for b.Loop() {
		_ = r.Highlight(reg, src, "go")
	}
}

func BenchmarkANSI(b *testing.B) {
	reg := lang.All()
	r := render.NewANSI(render.ANSIOptions{Theme: &theme.TokyoNight})
	src := strings.Repeat("package main\n// comment TODO fix\nfunc add(a, b int) int { return a + b }\n", 20)
	b.SetBytes(int64(len(src)))
	b.ReportAllocs()
	for b.Loop() {
		_ = r.Highlight(reg, src, "go")
	}
}
