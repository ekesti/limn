# limn

Tiny, fast, zero-dependency, synchronous syntax highlighter for Go - inspired by [pi0/rangi](https://github.com/pi0/rangi).

## Highlights

- **Zero dependencies:** pure standard-library Go (`CGO_ENABLED=0`).
- **Built for speed & low memory:**
  - `Token` is a 12-byte pointer-free struct (`uint32` UTF-8 byte offsets + `uint8` kind), keeping slices dense and invisible to GC scanning.
  - Byte-dispatched lightweight state machine (`NewStateGrammar`), pointer-free open-addressed `WordTable`, SIMD `strings.IndexByte`/`Index` skipping, and pooled streaming frames (`0 allocs/op` on `EachToken` & `TokenizeAppend`).
  - Adjacent same-kind tokens are coalesced automatically, and unmatched gaps are filled monotonically so tokens always form a complete, contiguous partition of `src`.
- **Linker-friendly & modular:**
  - `limn` - pure tokenizer engine, `NewStateGrammar` / `Cursor` / `RuleSet`, and `Detect` (zero theme or HTML/ANSI code).
  - `limn/lang` - 40 languages (+ aliases) with zero `init()` functions; importing `lang.Go()` lets `go build` dead-code-eliminate the rest.
  - `limn/theme` - 25 built-in hex color themes as pure static structs with zero `init()`.
  - `limn/render` - optional HTML (inline styles or CSS classes with `render.CSS` / `render.CSSVars`) and 24-bit ANSI post-processors.

## Install

```sh
go get github.com/ekesti/limn
```

## Quick Start

### Raw Tokens (zero-allocation streaming / editor integration)

```go
package main

import (
	"fmt"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
)

func main() {
	src := "package main\nfunc main() { println(\"hi\") }\n"
	g := lang.Go()

	// Stream tokens directly with 0 heap allocations:
	limn.EachToken(src, g, nil, func(tok limn.Token) {
		fmt.Printf("[%d:%d] %-6s %q\n", tok.Start, tok.End, tok.Kind, tok.Text(src))
	})

	// Or reuse a slice buffer across frames (0 allocs/op):
	var buf []limn.Token
	buf = limn.TokenizeAppend(buf[:0], src, g, nil)
	_ = buf
}
```

### HTML & Terminal Output

```go
package main

import (
	"fmt"

	"github.com/ekesti/limn"
	"github.com/ekesti/limn/lang"
	"github.com/ekesti/limn/render"
	"github.com/ekesti/limn/theme"
)

func main() {
	reg := lang.All()
	code := `const msg = "hello"`

	// Self-contained HTML with inline theme styles
	html := render.HTML(reg, code, render.HTMLOptions{
		Lang:  limn.Detect(code),
		Theme: &theme.TokyoNight,
	})

	// Or class-based HTML + generated CSS stylesheet
	classHTML := render.HTML(reg, code, render.HTMLOptions{
		Lang:    "js",
		Classes: true,
	})
	css := render.CSS(theme.GitHubDark, "")

	// 24-bit ANSI output for terminals
	ansi := render.ANSI(reg, code, "js", theme.TokyoNight)
	fmt.Println(html)
	fmt.Println(classHTML, css)
	fmt.Println(ansi)
}
```

### Custom Language via `RuleSet`

```go
mini := limn.NewRuleGrammar("mini", []limn.Rule{
	{Match: limn.Delimited("/*", "*/", true), Kind: limn.Comment},
	{Match: limn.Quoted('"', false, false), Kind: limn.String},
	{Match: limn.NotAfter('.', limn.Regex(`\b(let|return)\b`)), Kind: limn.Keyword},
	{Match: limn.RegexGroup(`([a-zA-Z_]\w*)\s*\(`, 1), Kind: limn.Func},
})
reg := lang.All().With(mini)
```

## Supported Languages (40)

`astro`, `bash` (`sh`, `shell`, `zsh`, `fish`, `console`), `c` (`h`), `cpp` (`c++`, `cc`, `cxx`, `hpp`), `cs` (`csharp`, `c#`), `css`, `dart`, `diff` (`patch`), `docker` (`dockerfile`), `go` (`golang`), `graphql` (`gql`), `html` (`htm`), `http`, `ini` (`conf`, `cfg`, `properties`, `dotenv`, `env`), `java`, `js` (`javascript`, `mjs`, `cjs`), `json` (`jsonc`, `json5`, `jsonl`, `ndjson`), `jsx`, `kt` (`kotlin`, `kts`), `lua`, `make` (`makefile`, `mk`), `md` (`markdown`), `nix`, `php`, `plain` (`text`, `txt`), `py` (`python`, `python3`), `rb` (`ruby`), `regex` (`regexp`), `rs` (`rust`), `scss` (`sass`, `less`), `sql` (`postgres`, `postgresql`, `sqlite`, `mysql`), `svelte`, `swift`, `toml`, `ts` (`typescript`, `mts`, `cts`), `tsx`, `vue`, `xml` (`svg`, `plist`), `yaml` (`yml`), `zig`.

## Built-in Themes (25)

`default`, `dark`, `atom-dark`, `catppuccin-latte`, `catppuccin-mocha`, `dracula`, `everforest-dark`, `everforest-light`, `geist-dark`, `geist-light`, `github-dark`, `github-dim`, `github-light`, `gruvbox-dark`, `gruvbox-light`, `monokai`, `night-owl`, `nord`, `one-light`, `solarized-dark`, `solarized-light`, `tokyo-night`, `vesper`, `vscode-dark-modern`, `vscode-light-modern`.

## CLI

```sh
go run ./cmd/limn -theme tokyo-night path/to/file.go
go run ./cmd/limn -html -lang ts < snippet.ts
```

## Benchmarks

Measured on AMD Ryzen 7 PRO 8840HS (`go test -bench=. -benchmem -benchtime=500ms ./...`):

| Benchmark | Throughput / Latency | Allocations |
| --- | --- | --- |
| `Detect` | 1569.60 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_md` | 521.86 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_json` | 509.93 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_sql` | 324.89 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_html` | 315.63 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_go` | 295.93 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_ts` | 292.22 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_py` | 291.95 MB/s | 0 B/op, 0 allocs/op |
| `TokenizeAppend_rs` | 275.04 MB/s | 0 allocs/op |
| `render.ANSI` (Go) | 165.95 MB/s | 1 alloc/op |
| `render.HTML` (Go) | 141.12 MB/s | 1 alloc/op |

## License

[MIT](LICENSE)
