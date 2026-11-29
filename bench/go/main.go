package main

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"github.com/alecthomas/chroma/v2"
	chromahtml "github.com/alecthomas/chroma/v2/formatters/html"
	"github.com/alecthomas/chroma/v2/lexers"
	"github.com/alecthomas/chroma/v2/styles"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

type corpusFile struct {
	label      string
	filename   string
	limnLang   string
	chromaLang string
}

var sink int

func blackBoxInt(v int) {
	sink ^= v
}

func measure(name string, bytesPerIter int, fn func()) float64 {
	for range 8 {
		fn()
	}
	target := 500 * time.Millisecond
	iters := 1
	for {
		start := time.Now()
		for range iters {
			fn()
		}
		elapsed := time.Since(start)
		if elapsed >= target || iters >= 1<<24 {
			return float64(bytesPerIter) * float64(iters) / (elapsed.Seconds() * 1_000_000.0)
		}
		if elapsed < 10*time.Millisecond {
			iters *= 16
		} else {
			iters *= 2
		}
	}
}

func chromaVersion() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "unknown"
	}
	for _, dep := range info.Deps {
		if dep.Path == "github.com/alecthomas/chroma/v2" {
			return dep.Version
		}
	}
	return "unknown"
}

func main() {
	reg := lang.All()
	formatter := chromahtml.New(chromahtml.PreventSurroundingPre(false))
	style := styles.Get("tokyonight-night")
	if style == nil {
		style = styles.Fallback
	}

	files := []corpusFile{
		{label: "go", filename: "sample.go", limnLang: "go", chromaLang: "go"},
		{label: "js", filename: "sample.js", limnLang: "js", chromaLang: "javascript"},
		{label: "rs", filename: "sample.rs", limnLang: "rs", chromaLang: "rust"},
		{label: "json", filename: "sample.json", limnLang: "json", chromaLang: "json"},
	}

	corpusDir := filepath.Join("..", "corpus")
	fmt.Printf("Go runtime: %s (%s/%s)\n", runtime.Version(), runtime.GOOS, runtime.GOARCH)
	fmt.Printf("Chroma v2:  %s (style=%s)\n\n", chromaVersion(), style.Name)
	fmt.Printf("%-14s %6s | %12s | %12s | %12s\n", "File", "Bytes", "limn tok", "limn html", "chroma html")
	fmt.Println(strings.Repeat("-", 68))

	tokBuf := make([]limn.Token, 0, 1024)
	for _, f := range files {
		raw, err := os.ReadFile(filepath.Join(corpusDir, f.filename))
		if err != nil {
			panic(err)
		}
		src := string(raw)
		n := len(raw)

		g := reg.Lookup(f.limnLang)
		if g == nil {
			panic("missing limn grammar: " + f.limnLang)
		}

		cLexer := chroma.Coalesce(lexers.Get(f.chromaLang))
		if cLexer == nil {
			panic("missing chroma lexer: " + f.chromaLang)
		}

		limnTok := measure("limn_tok/"+f.label, n, func() {
			tokBuf = limn.TokenizeAppend(tokBuf[:0], src, g, reg)
			blackBoxInt(len(tokBuf))
		})
		limnHTML := measure("limn_html/"+f.label, n, func() {
			out := render.HTML(reg, src, render.HTMLOptions{
				Lang:            f.limnLang,
				Theme:           &theme.TokyoNight,
				HideLineNumbers: true,
			})
			blackBoxInt(len(out))
		})
		chromaHTML := measure("chroma_html/"+f.label, n, func() {
			it, err := cLexer.Tokenise(nil, src)
			if err != nil {
				panic(err)
			}
			var sb strings.Builder
			sb.Grow(n * 8)
			if err := formatter.Format(&sb, style, it); err != nil {
				panic(err)
			}
			blackBoxInt(sb.Len())
		})

		fmt.Printf("%-14s %6d | %9.2f MB | %9.2f MB | %9.2f MB\n", f.filename, n, limnTok, limnHTML, chromaHTML)
	}
}
