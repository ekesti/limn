# limn

[![CI](https://github.com/ekesti/limn/actions/workflows/ci.yml/badge.svg)](https://github.com/ekesti/limn/actions/workflows/ci.yml)
[![Go Reference](https://pkg.go.dev/badge/github.com/ekesti/limn.svg)](https://pkg.go.dev/github.com/ekesti/limn)
[![crates.io](https://img.shields.io/crates/v/limn-hl.svg)](https://crates.io/crates/limn-hl)
[![npm](https://img.shields.io/npm/v/limn-hl.svg)](https://www.npmjs.com/package/limn-hl)

Fast, lightweight, zero-dependency, synchronous syntax highlighter with native runtimes for Go, Rust, JS/TS, Zig, and C.

Includes [59 languages and 26 themes](docs/languages.md), built-in language detection, HTML output, and 24-bit ANSI output.

## Disclaimer

`limn` is a lexical highlighter, not a parser or semantic analyzer. It classifies tokens by scanning source text directly (keywords, types, strings, escapes, comments, numbers, regexes, template interpolations, and embedded blocks like `<script>`/`<style>` or Markdown fences) without building an AST or resolving symbols across scopes.

Because of that, its output differs from Tree-sitter or TextMate/Oniguruma highlighters (such as Shiki or syntect). Context-dependent constructs like complex generics, type vs. value disambiguation, and fine-grained TextMate scope hierarchies are intentionally out of scope in exchange for instant startup, zero dependencies, and high throughput. Likewise, `Detect` picks a language whose tokenizer highlights the snippet well rather than acting as a strict dialect classifier on short or ambiguous code.

If you need AST/semantic highlighting or exact VS Code / TextMate scope parity, use Tree-sitter or Shiki instead. `limn` is a better fit for editors, TUIs, CLIs, streaming output, and other real-time or latency-sensitive paths where synchronous highlighting, instant startup, and small footprint matter most.

## Performance

End-to-end HTML highlighting throughput on ~3-4 KB source files (higher is better; full tokenization numbers up to 1 GB/s and reproduction steps in [`docs/benchmarks.md`](docs/benchmarks.md)):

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

## Usage

### Go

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
	html := render.HTML(reg, src, render.HTMLOptions{
		Lang:  detected,
		Theme: &theme.TokyoNight,
	})
	ansi := render.ANSI(reg, src, detected, &theme.TokyoNight)

	// Class-based HTML paired with a generated stylesheet or CSS variables
	classed := render.HTML(reg, src, render.HTMLOptions{Lang: detected, Classes: true})
	sheet := render.CSS(&theme.TokyoNight, "limn")

	// Direct zero-copy token streaming
	limn.EachToken(src, reg.Lookup(detected), reg, func(tok limn.Token) {
		fmt.Printf("%s: %q\n", tok.Kind, src[tok.Start:tok.End])
	})
	_, _, _ = html, ansi, sheet
	_ = classed
}
```

### Rust

```sh
cargo add limn-hl
```

```rust
use limn::{lang, render, theme};

fn main() {
    let src = "fn main() { println!(\"hello\"); }\n";
    let reg = lang::all();
    let detected = limn::detect(src); // or limn::detect_in(reg, src)

    let html = render::html(
        reg,
        src,
        render::HtmlOptions {
            lang: detected,
            theme: Some(&theme::TOKYO_NIGHT),
            ..Default::default()
        },
    );
    let ansi = render::ansi(reg, src, detected, &theme::TOKYO_NIGHT);

    limn::each_token(src, reg.lookup(detected), Some(reg), |tok| {
        println!("{:?}: {:?}", tok.kind, &src[tok.start as usize..tok.end as usize]);
    });
    let _ = (html, ansi);
}
```

To shrink binary size, disable default features and select only what you need (`all-langs` or individual `lang-*` groups from [`docs/languages.md`](docs/languages.md), plus `detect`, `themes`, and `render`):

```toml
[dependencies]
limn-hl = { version = "0.1", default-features = false, features = ["lang-js", "render"] }
```

### JavaScript / TypeScript

```sh
npm install limn-hl
```

```ts
import { Registry, eachToken } from "limn-hl";
import { detect, detectIn } from "limn-hl/detect";
import { all, rs, ts } from "limn-hl/lang";
import { ansi, cssVars, html } from "limn-hl/render";
import { githubDark, tokyoNight } from "limn-hl/theme";

const src = `export const greet = (name: string) => \`hi \${name}\`;\n`;

// All 59 languages
const reg = all();
const detected = detect(src);
const outHtml = html(reg, src, { lang: detected, theme: githubDark });
const outAnsi = ansi(reg, src, detected, tokyoNight);

// Tree-shaken subset registry + scoped detection + CSS variables
const subset = new Registry([ts(), rs()]);
const scopedLang = detectIn(subset, src);
const classed = html(subset, src, { lang: scopedLang, classes: true });
const vars = cssVars(githubDark, "limn");

eachToken(src, subset.lookup(scopedLang), subset, (tok) => {
  console.log(tok.kind, src.slice(tok.start, tok.end));
});
```

### Zig

```sh
zig fetch --save git+https://github.com/ekesti/limn
```

```zig
const std = @import("std");
const limn = @import("limn");

pub fn highlight(alloc: std.mem.Allocator, src: []const u8) !void {
    const reg = limn.lang.all();
    const detected = limn.detect(src); // or limn.detectIn(reg, src)

    const html = try limn.render.html(alloc, reg, src, .{
        .lang = detected,
        .theme = &limn.theme.tokyo_night,
    });
    defer alloc.free(html);

    const ansi = try limn.render.ansi(alloc, reg, src, detected, &limn.theme.tokyo_night);
    defer alloc.free(ansi);
}
```

### C

Build the C99 static and shared libraries with Zig:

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

### CLI

```sh
go install github.com/ekesti/limn/cmd/limn@latest
```

```sh
limn -theme tokyo-night path/to/file.go
limn -html -classes -lang ts < snippet.ts
limn -list-langs
limn -list-themes
```

## API and HTML Styling

| Operation | Go | Rust | JS / TS | Zig | C |
| --- | --- | --- | --- | --- | --- |
| Detect | `limn.Detect` | `limn::detect` | `detect` (`limn-hl/detect`) | `limn.detect` | `limn_detect` |
| Detect (scoped) | `limn.DetectIn` | `limn::detect_in` | `detectIn` (`limn-hl/detect`) | `limn.detectIn` | - |
| Tokenize | `EachToken` / `Tokenize` | `each_token` / `tokenize` | `eachToken` / `tokenize` | `eachToken` / `tokenize` | `limn_each_token` / `limn_tokenize` |
| Split lines | `SplitLines` | `split_lines` | `splitLines` | `splitLines` | - |
| HTML | `render.HTML` | `render::html` | `html` (`limn-hl/render`) | `render.html` | `limn_render_html` |
| ANSI (24-bit) | `render.ANSI` / `WriteANSI` | `render::ansi` / `write_ansi` | `ansi` (`limn-hl/render`) | `render.ansi` | `limn_render_ansi` |

HTML emits inline styles by default. Enable `Classes` / `classes` (default prefix `limn`) to emit class spans, and generate stylesheets with `CSS` / `css` or CSS custom properties with `CSSVars` / `css_vars` / `cssVars` for light/dark themes. Inline `<code>` mode and line-number toggles are also supported.

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

## How It Works

### Grammar and VM

Multi-target support does not rely on FFI bindings (other than the C library built from Zig) or maintaining separate per-language parsers for each ecosystem. To keep maintenance low and output identical across targets, all 59 language specs are written once in a small TypeScript DSL (inspired by [monogram](https://github.com/johnsoncodehk/monogram)) under [`grammars/`](grammars), alongside color palettes in [`themes/`](themes). [`tools/compiler/`](tools/compiler) compiles them into bytecode tables and 256-byte dispatch tables for Go, Rust, JS/TS, and Zig. Each target runtime is a small scanner VM that executes those tables directly over UTF-8 bytes without a regex engine.

See [`docs/vm.md`](docs/vm.md) for the VM instruction set, bytecode layout, and steps to add a language.

### Detector

Instead of hand-written keyword/regex heuristics or trial-highlighting against every grammar (as in `highlight.js`'s `highlightAuto`), [`tools/detect/`](tools/detect) trains a sparse `int8` linear classifier against `limn`'s own tokenizers and exports [`grammars/detect_model.json`](grammars/detect_model.json) (58.5 KB). [`tools/compiler/`](tools/compiler) emits sorted weight tables for every target.

At runtime, `Detect` checks shebangs and unambiguous headers first, then scores the first 4 KB in a single pass with 0 heap allocations in Go, Rust, and Zig. Its training objective is picking a language that highlights the snippet well rather than guaranteeing exact dialect classification on ambiguous code (on our 19k repo-disjoint test set it reaches 96.6% highlight equivalence and 89.0% exact accuracy across 59 languages). For example, `fn main() {}` may classify as `wgsl` instead of `rs`, while both produce identical highlight tokens.

See [`tools/detect/README.md`](tools/detect/README.md) for the training pipeline and Go highlight scorer.

## Documentation

- [`docs/languages.md`](docs/languages.md): Supported languages (59), aliases, Cargo groups, and built-in themes (26).
- [`docs/benchmarks.md`](docs/benchmarks.md): Tokenization throughput, HTML comparison, and reproduction steps.
- [`docs/vm.md`](docs/vm.md): Scanner VM instruction set, bytecode format, and adding a language.
- [`tools/detect/README.md`](tools/detect/README.md): Offline detector training toolchain and Go highlight scorer.

## License

[MIT](LICENSE). Made by [Ray](https://github.com/so1ve) & [Ekesti Labs](https://github.com/ekesti) with ♥️
