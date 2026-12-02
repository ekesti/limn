package goldmarklimn_test

import (
	"bytes"
	"strings"
	"sync"
	"testing"

	"github.com/ekesti/limn"
	goldmarklimn "github.com/ekesti/limn/integrations/go/goldmarklimn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
	"github.com/yuin/goldmark"
)

func renderMarkdown(t *testing.T, md goldmark.Markdown, src string) string {
	t.Helper()
	var buf bytes.Buffer
	if err := md.Convert([]byte(src), &buf); err != nil {
		t.Fatalf("goldmark.Convert failed: %v", err)
	}
	return buf.String()
}

func TestInlineThemeHighlight(t *testing.T) {
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				HTML: render.HTMLOptions{Theme: &theme.TokyoNight},
			}),
		),
	)

	out := renderMarkdown(t, md, "# Heading\n\n```go\npackage main\nfunc main() { println(\"hi\") }\n```\n")

	for _, want := range []string{
		"<h1>Heading</h1>",
		`class="limn limn-lang-go"`,
		`data-lang="go"`,
		"background:" + theme.TokyoNight.Bg,
		"package</span>",
		`"hi"</span>`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("output missing %q:\n%s", want, out)
		}
	}
}

func TestClassesAndLineNumbers(t *testing.T) {
	reg := limn.NewRegistry(lang.PY())
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				Registry: reg,
				HTML: render.HTMLOptions{
					Classes:     true,
					ClassPrefix: "hl",
					LineNumbers: true,
				},
			}),
		),
	)

	out := renderMarkdown(t, md, "```py title=demo.py\nx = 1\ny = 2\n```\n")

	for _, want := range []string{
		`class="hl hl-lang-py hl-numbered"`,
		`<span class="hl-numbers" aria-hidden="true">1` + "\n" + `2</span>`,
		`<span class="hl-num">1</span>`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("output missing %q:\n%s", want, out)
		}
	}
	if strings.Contains(out, "style=") {
		t.Errorf("expected no inline styles in classes mode:\n%s", out)
	}
}

func TestAutoDetectUnlabeledFence(t *testing.T) {
	reg := limn.NewRegistry(lang.Go(), lang.PY())
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				Registry:   reg,
				HTML:       render.HTMLOptions{Classes: true},
				AutoDetect: true,
			}),
		),
	)

	out := renderMarkdown(t, md, "```\npackage main\n\nimport \"fmt\"\n\nfunc main() { fmt.Println(1) }\n```\n")

	if !strings.Contains(out, `data-lang="go"`) {
		t.Errorf("expected detected language go, got:\n%s", out)
	}
	if !strings.Contains(out, `<span class="limn-kwd">package</span>`) {
		t.Errorf("expected highlighted Go keyword, got:\n%s", out)
	}
}

func TestEscapingAndConcurrency(t *testing.T) {
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				HTML: render.HTMLOptions{Classes: true},
			}),
		),
	)
	src := "```ts\nconst ok = a < b && c > d;\n```\n"

	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			out := renderMarkdown(t, md, src)
			if !strings.Contains(out, "&lt;") || !strings.Contains(out, "&amp;&amp;") || !strings.Contains(out, "&gt;") {
				t.Errorf("HTML escaping failed:\n%s", out)
			}
		}()
	}
	wg.Wait()
}
