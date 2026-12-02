![header](https://raw.githubusercontent.com/ekesti/limn/main/assets/og.png)

### limn

[![Playground](https://img.shields.io/badge/playground-live-5da994)](https://ekesti.github.io/limn/)
[![CI](https://github.com/ekesti/limn/actions/workflows/ci.yml/badge.svg)](https://github.com/ekesti/limn/actions/workflows/ci.yml)
[![Go Reference](https://pkg.go.dev/badge/github.com/ekesti/limn.svg)](https://pkg.go.dev/github.com/ekesti/limn)
[![crates.io](https://img.shields.io/crates/v/limn-hl.svg)](https://crates.io/crates/limn-hl)
[![npm](https://img.shields.io/npm/v/limn-hl.svg)](https://www.npmjs.com/package/limn-hl)

A fast, zero-dependency, synchronous lexical syntax highlighter. Try it in the [online playground](https://ekesti.github.io/limn/).

- **Unified.** One shared grammar spec compiled into native runtimes for Go, Rust, JS/TS, and Zig (plus a prebuilt C99 ABI library), producing identical tokens across targets.
- **Compact.** Zero runtime dependencies, bytecode-driven grammars, selective imports, and 48-330 MB/s end-to-end HTML throughput.
- **Self-contained.** Ships with [85 languages and 26 themes](https://github.com/ekesti/limn/blob/main/docs/languages.md), offline language detection, HTML and 24-bit ANSI renderers, zero-copy token streaming, and [framework integrations](https://github.com/ekesti/limn/blob/main/docs/integrations.md).

> [!NOTE]
> `limn` is a lexical highlighter. It does not build an AST or resolve symbols across scopes; use Tree-sitter or Shiki when you need semantic highlighting or VS Code TextMate scope parity.

#### Why limn?

Syntax highlighters usually make you give up at least one of **speed**, **footprint**, or **highlighting quality**:

- **TextMate & parser engines** (Shiki, syntect, Tree-sitter) maximize accuracy, but pull in Oniguruma, async WASM loaders, or multi-megabyte grammar bundles and run around 1 MB/s.
- **Regex lexers** (Prism, highlight.js, Chroma) are lighter to embed, but backtrack on regexes, break on stateful edge cases (nested interpolation, raw strings, embedded languages), and diverge across ecosystems.

`limn` targets the sweet spot across all three: a zero-dependency bytecode scanner VM that handles stateful syntax cleanly, stays compact (selective imports, ~117 KB gzipped in JS for all 85 languages, 26 themes, and offline detection), and runs synchronously at 48-330 MB/s with identical tokens across every runtime.

#### Performance

End-to-end HTML highlighting throughput on ~3-4 KB source files (higher is better; full tokenization numbers up to 1 GB/s and reproduction steps in [`docs/benchmarks.md`](https://github.com/ekesti/limn/blob/main/docs/benchmarks.md)):

| Ecosystem | Library | `sample.go` | `sample.js` | `sample.rs` | `sample.json` | vs. limn |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Go | **limn** | **195.81 MB/s** | **140.61 MB/s** | **182.04 MB/s** | **223.23 MB/s** | baseline |
| Go | Chroma (`v2.27.0`) | 1.02 MB/s | 1.20 MB/s | 0.95 MB/s | 2.99 MB/s | 75x to 192x slower |
| Rust | **limn** | **282.16 MB/s** | **192.72 MB/s** | **242.79 MB/s** | **331.27 MB/s** | baseline |
| Rust | syntect (`5.3.0`, `onig`) | 2.54 MB/s | 1.02 MB/s | 2.05 MB/s | 5.00 MB/s | 66x to 189x slower |
| Node.js | **limn** | **87.28 MB/s** | **48.08 MB/s** | **70.28 MB/s** | **91.01 MB/s** | baseline |
| Node.js | Prism (`1.30.0`) | 16.81 MB/s | 6.08 MB/s | 10.97 MB/s | 16.96 MB/s | 5.2x to 7.9x slower |
| Node.js | highlight.js (`11.12.0`) | 15.08 MB/s | 3.40 MB/s | 10.39 MB/s | 4.19 MB/s | 5.8x to 21.7x slower |
| Node.js | Shiki (`4.6.0`) | 0.68 MB/s | 0.49 MB/s | 0.72 MB/s | 1.56 MB/s | 58x to 128x slower |

#### Usage

##### Go

```sh
go get github.com/ekesti/limn
```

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
	src := "package main\nfunc main() { println(\"hello\") }\n"
	reg := lang.All()
	detected := limn.Detect(src) // or limn.DetectIn(reg, src) for subset registries

	// Inline-styled HTML and 24-bit ANSI output
	htmlRenderer := render.NewHTML(render.HTMLOptions{Theme: &theme.TokyoNight})
	html := htmlRenderer.Highlight(reg, src, detected)

	ansiRenderer := render.NewANSI(render.ANSIOptions{Theme: &theme.TokyoNight})
	ansi := ansiRenderer.Highlight(reg, src, detected)

	// Class-based HTML paired with a generated stylesheet or CSS variables
	classed := render.NewHTML(render.HTMLOptions{Classes: true}).Highlight(reg, src, detected)
	sheet := render.CSS(&theme.TokyoNight, "limn")

	// Direct zero-copy token streaming
	limn.EachToken(src, reg.Lookup(detected), reg, func(tok limn.Token) {
		fmt.Printf("%s: %q\n", tok.Kind, src[tok.Start:tok.End])
	})
	_, _, _ = html, ansi, sheet
	_ = classed
}
```

##### Rust

```sh
cargo add limn-hl
```

```rust
use limn::{lang, render, theme};

fn main() {
    let src = "fn main() { println!(\"hello\"); }\n";
    let reg = lang::all();
    let detected = limn::detect(src); // or limn::detect_in(reg, src)

    let html_renderer = render::HtmlRenderer::new(render::HtmlOptions {
        theme: Some(&theme::TOKYO_NIGHT),
        ..Default::default()
    });
    let html = html_renderer.highlight(reg, src, detected);

    let ansi_renderer = render::AnsiRenderer::new(render::AnsiOptions {
        theme: Some(&theme::TOKYO_NIGHT),
        ..Default::default()
    });
    let ansi = ansi_renderer.highlight(reg, src, detected);

    limn::each_token(src, reg.lookup(detected), Some(reg), |tok| {
        println!("{:?}: {:?}", tok.kind, &src[tok.start as usize..tok.end as usize]);
    });
    let _ = (html, ansi);
}
```

To shrink binary size, disable default features and select only what you need (`all-langs` or individual `lang-*` groups from [`docs/languages.md`](https://github.com/ekesti/limn/blob/main/docs/languages.md), plus `detect`, `themes`, and `render`):

```toml
[dependencies]
limn-hl = { version = "0.3", default-features = false, features = ["lang-js", "render"] }
```

##### JavaScript / TypeScript

```sh
npm install limn-hl
```

```ts
import { Registry, eachToken } from "limn-hl";
import { detect, detectIn } from "limn-hl/detect";
import { all, rs, ts } from "limn-hl/lang";
import { AnsiRenderer, cssVars, HtmlRenderer } from "limn-hl/render";
import { githubDark, tokyoNight } from "limn-hl/theme";

const src = `export const greet = (name: string) => \`hi \${name}\`;\n`;

// All built-in languages
const reg = all();
const detected = detect(src);
const outHtml = new HtmlRenderer({ theme: githubDark }).highlight(reg, src, detected);
const outAnsi = new AnsiRenderer({ theme: tokyoNight }).highlight(reg, src, detected);

// Tree-shaken subset registry + scoped detection + CSS variables
const subset = new Registry([ts(), rs()]);
const scopedLang = detectIn(src, subset);
const classed = new HtmlRenderer({ classes: true }).highlight(subset, src, scopedLang);
const vars = cssVars(githubDark, "limn");

eachToken(src, subset.lookup(scopedLang), subset, (tok) => {
  console.log(tok.kind, src.slice(tok.start, tok.end));
});
```

##### Zig

```sh
zig fetch --save git+https://github.com/ekesti/limn
```

```zig
const std = @import("std");
const limn = @import("limn");

pub fn highlight(alloc: std.mem.Allocator, src: []const u8) !void {
    const reg = limn.lang.all();
    const detected = limn.detect(src); // or limn.detectIn(reg, src)

    const html_r = limn.render.HtmlRenderer.init(.{ .theme = &limn.theme.tokyo_night });
    const html = try html_r.highlight(alloc, reg, src, detected);
    defer alloc.free(html);

    const ansi_r = limn.render.AnsiRenderer.init(.{ .theme = &limn.theme.tokyo_night });
    const ansi = try ansi_r.highlight(alloc, reg, src, detected);
    defer alloc.free(ansi);
}
```

##### C

Download prebuilt C99 shared libraries (`liblimn` + `limn.h`) for Linux, macOS, and Windows from [GitHub Releases](https://github.com/ekesti/limn/releases), or build static and shared libraries from source with Zig:

```sh
zig build -Doptimize=ReleaseFast
# Produces zig-out/include/limn.h, zig-out/lib/liblimn.a, zig-out/lib/liblimn.so
```

```c
#include "limn.h"
#include <stdio.h>
#include <string.h>

int main(void) {
  const char *src = "int main(void) { return 0; }\n";
  size_t len = strlen(src);

  size_t lang_len = 0;
  const char *lang = limn_detect(src, len, &lang_len);

  limn_html_options opts = {
      .lang = lang,
      .lang_len = lang_len,
      .theme = "tokyo-night",
      .theme_len = 11,
  };
  limn_string html = limn_render_html(src, len, &opts);
  if (html.ptr) {
    printf("%s\n", html.ptr);
    limn_string_free(html);
  }
  return 0;
}
```

##### CLI

```sh
go install github.com/ekesti/limn/cmd/limn@latest
```

```sh
limn -theme tokyo-night path/to/file.go
limn -html -classes -lang ts < snippet.ts
limn -list-langs
limn -list-themes
```

#### API and HTML Styling

| Operation | Go | Rust | JS / TS | Zig | C |
| --- | --- | --- | --- | --- | --- |
| Detect | `limn.Detect` | `limn::detect` | `detect` (`limn-hl/detect`) | `limn.detect` | `limn_detect` |
| Detect (scoped) | `limn.DetectIn` | `limn::detect_in` | `detectIn` (`limn-hl/detect`) | `limn.detectIn` | - |
| Tokenize | `EachToken` / `Tokenize` | `each_token` / `tokenize` | `eachToken` / `tokenize` | `eachToken` / `tokenize` | `limn_each_token` / `limn_tokenize` |
| Split lines | `SplitLines` | `split_lines` | `splitLines` | `splitLines` | - |
| HTML | `render.NewHTML` (`HTMLRenderer`) | `render::HtmlRenderer` | `HtmlRenderer` (`limn-hl/render`) | `render.HtmlRenderer` | `limn_render_html` |
| ANSI (24-bit) | `render.NewANSI` (`ANSIRenderer`) | `render::AnsiRenderer` | `AnsiRenderer` (`limn-hl/render`) | `render.AnsiRenderer` | `limn_render_ansi` |

`HtmlRenderer` and `AnsiRenderer` precompute token tags and escape sequences once and expose `.highlight(...)` (tokenize + render) and `.render(...)` (render existing tokens). HTML emits `<pre><code>` blocks with inline styles by default; set `Wrapper` / `wrapper` to `code` (inline `<code>`) or `none` (bare `<span>` spans), enable `LineNumbers` / `lineNumbers`, or switch to `Classes` / `classes` (default prefix `limn`) paired with `CSS` / `css` or `CSSVars` / `css_vars` / `cssVars`.

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

#### How It Works

##### Grammar and VM

Multi-target support does not rely on FFI bindings (other than the C library built from Zig) or maintaining separate per-language parsers for each ecosystem. To keep maintenance low and output identical across targets, all language specs are written once in a small TypeScript DSL (inspired by [monogram](https://github.com/johnsoncodehk/monogram)) under [`syntax/`](https://github.com/ekesti/limn/tree/main/syntax), alongside color palettes in [`themes/`](https://github.com/ekesti/limn/tree/main/themes). [`tools/compiler/`](https://github.com/ekesti/limn/tree/main/tools/compiler) compiles them into bytecode tables and 256-byte dispatch tables for Go, Rust, JS/TS, and Zig. Each target runtime is a small scanner VM that executes those tables directly over UTF-8 bytes without a regex engine.

See [`docs/vm.md`](https://github.com/ekesti/limn/blob/main/docs/vm.md) for the VM instruction set, bytecode layout, and steps to add a language.

##### Detector

Instead of hand-written keyword/regex heuristics or trial-highlighting against every grammar (as in `highlight.js`'s `highlightAuto`), [`tools/detect/`](https://github.com/ekesti/limn/tree/main/tools/detect) trains a sparse `int8` linear classifier against `limn`'s own tokenizers and exports [`tools/detect/model.json`](https://github.com/ekesti/limn/blob/main/tools/detect/model.json) (89.2 KB binary). [`tools/compiler/`](https://github.com/ekesti/limn/tree/main/tools/compiler) hashes feature keys with FNV-1a (`u32`) and emits sorted weight tables for every target.

At runtime, `Detect` checks shebangs and unambiguous headers first, then scores the first 4 KB in a single pass with 0 heap allocations in Go, Rust, and Zig. Its training objective is picking a language that highlights the snippet well rather than guaranteeing exact dialect classification on ambiguous code (on our repo-disjoint test set it reaches 97.1% highlight equivalence and 89.8% exact accuracy). For example, `fn main() {}` may classify as `wgsl` instead of `rs`, while both produce identical highlight tokens.

See [`tools/detect/README.md`](https://github.com/ekesti/limn/blob/main/tools/detect/README.md) for the training pipeline and Go highlight scorer.

#### Documentation

- [`docs/integrations.md`](https://github.com/ekesti/limn/blob/main/docs/integrations.md): Framework integrations (`rehype`, `markdown-it`, `marked`, `goldmark`, `ratatui`, `pulldown-cmark`) and React/Vue recipes.
- [`docs/languages.md`](https://github.com/ekesti/limn/blob/main/docs/languages.md): Supported languages, aliases, Cargo groups, and built-in themes.
- [`docs/benchmarks.md`](https://github.com/ekesti/limn/blob/main/docs/benchmarks.md): Tokenization throughput, HTML comparison, and reproduction steps.
- [`docs/vm.md`](https://github.com/ekesti/limn/blob/main/docs/vm.md): Scanner VM instruction set, bytecode format, and adding a language.
- [`tools/detect/README.md`](https://github.com/ekesti/limn/blob/main/tools/detect/README.md): Offline detector training toolchain and Go highlight scorer.

### License

[MIT](https://github.com/ekesti/limn/blob/main/LICENSE). Made by [Ray](https://github.com/so1ve) & [Ekesti Labs](https://github.com/ekesti) with ♥️
