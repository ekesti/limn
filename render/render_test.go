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

	// Whitespace-bridged span merging: merges across spaces/tabs, not across newlines,
	// leaves trailing spaces outside, and never merges underlined styles.
	merged := bare.Highlight(reg, "pub async\tfn main() {}\npub fn  ", "rs")
	wantMerged := `<span style="color:#bb9af7">pub async` + "\t" + `fn</span> <span style="color:#7aa2f7">main</span><span style="color:#737aa2">() {}</span>` + "\n" + `<span style="color:#bb9af7">pub fn</span>  `
	if merged != wantMerged {
		t.Errorf("merged HTML mismatch:\ngot:  %q\nwant: %q", merged, wantMerged)
	}
	if got := bare.Render("pub async\tfn main() {}\npub fn  ", reg.Tokenize("pub async\tfn main() {}\npub fn  ", "rs")); got != merged {
		t.Errorf("Render vs Highlight merged mismatch:\ngot:  %q\nwant: %q", got, merged)
	}

	ulTheme := theme.TokyoNight.WithStyle(limn.Keyword, theme.StyleUnderline)
	ulHTML := render.NewHTML(render.HTMLOptions{Theme: &ulTheme, Wrapper: render.WrapperNone}).Highlight(reg, "pub fn", "rs")
	wantUL := `<span style="color:#bb9af7;text-decoration:underline">pub</span> <span style="color:#bb9af7;text-decoration:underline">fn</span>`
	if ulHTML != wantUL {
		t.Errorf("underline should not merge across whitespace:\ngot:  %q\nwant: %q", ulHTML, wantUL)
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

	// Built-in theme comment italic style and custom bold/underline styles.
	if got := r.Highlight(reg, src, "js"); !strings.Contains(got, "\x1b[3;38;2;81;89;125m// note\x1b[0m") {
		t.Fatalf("expected italic comment sequence from theme style, got %q", got)
	}
	boldKwd := theme.TokyoNight.WithStyle(limn.Keyword, theme.StyleBold|theme.StyleUnderline)
	if got := render.NewANSI(render.ANSIOptions{Theme: &boldKwd}).Highlight(reg, "const x = 1", "js"); !strings.Contains(got, "\x1b[1;4;38;2;187;154;247mconst\x1b[0m") {
		t.Fatalf("expected bold+underline keyword ANSI, got %q", got)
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

	rules := render.CSSVarRules("")
	for _, want := range []string{
		".limn { background: var(--limn-bg); color: var(--limn-fg); }",
		".limn-numbers { color: var(--limn-numbers); }",
		".limn-kwd { color: var(--limn-kwd); }",
		".limn-cmnt { color: var(--limn-cmnt); font-style: italic; }",
		".limn-err { color: var(--limn-err); }",
	} {
		if !strings.Contains(rules, want) {
			t.Errorf("CSSVarRules missing %q\ngot:\n%s", want, rules)
		}
	}
	if !strings.Contains(render.CSSVarRules("sh"), ".sh-kwd { color: var(--sh-kwd); }") {
		t.Errorf("custom prefix CSSVarRules failed")
	}

	derived := theme.TokyoNight.
		With(limn.Comment, "#666666").
		WithStyle(limn.Comment, 0).
		WithStyle(limn.Keyword, theme.StyleBold)
	plainCmnt := render.NewHTML(render.HTMLOptions{Theme: &derived}).Highlight(lang.All(), "const x = 1 // hi", "js")
	if !strings.Contains(plainCmnt, `style="color:#666666"`) || strings.Contains(plainCmnt, "font-style:italic") {
		t.Errorf("theme style override mismatch: %q", plainCmnt)
	}
	if !strings.Contains(plainCmnt, `style="color:#bb9af7;font-weight:bold"`) {
		t.Errorf("expected bold keyword HTML: %q", plainCmnt)
	}
	if cssOut := render.CSS(&derived, ""); !strings.Contains(cssOut, ".limn-kwd { color: #bb9af7; font-weight: bold; }") || strings.Contains(cssOut, "font-style: italic") {
		t.Errorf("expected CSS to reflect theme styles: %s", cssOut)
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
