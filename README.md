# limn

Tiny, fast, zero-dependency, synchronous syntax highlighter.

## Highlights

- **Zero dependencies:** self-contained native implementations with zero third-party runtime dependencies (Go with `CGO_ENABLED=0`, safe Rust with `#[forbid(unsafe_code)]`).
- **Built for speed & low memory:**
  - `Token` is a 12-byte pointer-free struct (`uint32` / `u32` UTF-8 byte offsets + `uint8` / `TokenKind`), keeping slices dense and cache-friendly.
  - Byte-dispatched lightweight state machine (`NewStateGrammar` / `new_state_grammar`), pointer-free open-addressed `WordTable`, SIMD byte scanning, and zero-allocation streaming (`each_token` / `TokenizeAppend`).
  - Adjacent same-kind tokens are coalesced automatically, and unmatched gaps are filled monotonically so tokens always form a complete, contiguous partition of `src`.
- **Linker-friendly, modular & verified:**
  - Shared single-source theme palette (`spec/themes.json`) and cross-language golden fixture suite (`fixtures/`).
  - Go: `limn`, `limn/lang` (40 languages, zero `init()`), `limn/theme` (25 pure hex themes), `limn/render` (HTML, `render.CSS` / `render.CSSVars`, 24-bit ANSI).
  - Rust: `limn-hl` (imported as `limn`) with Cargo feature gates (`lang-clike`, `lang-js`, `lang-scripting`, `lang-data`, `lang-markup`, `lang-shell`, `themes`, `render`, `detect`).

## Install

### Go

```sh
go get github.com/ekesti/limn
```

### Rust

```toml
[dependencies]
limn-hl = "0.1" # use limn::{detect, lang, render, theme};
```

Run `just check` in `devenv shell` to verify theme generation, formatting, linters, and test suites across all implementations.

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
	css := render.CSS(theme.GithubDark, "")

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

## Design & Scope

`limn` is a fast, zero-dependency, synchronous lexical highlighter designed for native, standalone implementations. It targets 200-500 MB/s throughput with zero heap allocations (`0 allocs/op`) on token streams.

- **What it guarantees:** strict lexical boundaries (strings, escapes, raw and multiline quotes, nested comments, regex literals, template/string interpolations, markup tags and attributes), non-keyword member and object-key disambiguation, and lightweight single-token type-intro highlighting (`type`, `struct`, `class`, `interface`, `enum`, `trait`, `->`).
- **Explicit non-goals:** `limn` is intentionally **not** a parser, AST builder, or semantic highlighter. Deep syntactic disambiguation (such as arbitrary TypeScript/Rust generic angle-bracket expressions or full type-annotation grammars) is deliberately out of scope to keep state machines small, predictable, and fast. Use Tree-sitter or Shiki when full syntactic or semantic accuracy is required.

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
