# limn

[![CI](https://github.com/ekesti/limn/actions/workflows/ci.yml/badge.svg)](https://github.com/ekesti/limn/actions/workflows/ci.yml)
[![Go Reference](https://pkg.go.dev/badge/github.com/ekesti/limn.svg)](https://pkg.go.dev/github.com/ekesti/limn)
[![crates.io](https://img.shields.io/crates/v/limn-hl.svg)](https://crates.io/crates/limn-hl)
[![npm](https://img.shields.io/npm/v/limn-hl.svg)](https://www.npmjs.com/package/limn-hl)

An extremely fast, zero-dependency, synchronous syntax highlighter for multiple languages. Includes 59 languages, 26 built-in themes, language auto-detection, and HTML or 24-bit ANSI output.

| Target | Package | Highlights |
| --- | --- | --- |
| Go | `github.com/ekesti/limn` | Pure Go stdlib, CLI included |
| Rust | `limn-hl` (imported as `limn`) | Zero dependencies, modular Cargo features |
| JavaScript / TypeScript | `limn-hl` | Tree-shakeable ESM with TypeScript types |
| Zig | `github.com/ekesti/limn` (`limn`) | Zero-dependency Zig stdlib, comptime tables |
| C | `zig/include/limn.h` (`liblimn`) | C99 ABI built from Zig (`liblimn.a` / `liblimn.so`) |

## Quick Start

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
	src := "package main\nfunc main() { println(\"hi\") }\n"
	reg := lang.All()
	detected := limn.Detect(src)

	html := render.HTML(reg, src, render.HTMLOptions{
		Lang:  detected,
		Theme: &theme.TokyoNight,
	})
	ansi := render.ANSI(reg, src, detected, &theme.TokyoNight)

	fmt.Println(html)
	fmt.Print(ansi)
}
```

### Rust

```sh
cargo add limn-hl
```

```rust
use limn::render::{self, HtmlOptions};
use limn::{detect, lang, theme};

fn main() {
    let src = "fn main() { println!(\"hi\"); }\n";
    let reg = lang::all();
    let detected = detect(src);

    let html = render::html(
        reg,
        src,
        HtmlOptions {
            lang: detected,
            theme: Some(&theme::TOKYO_NIGHT),
            ..HtmlOptions::default()
        },
    );
    let ansi = render::ansi(reg, src, detected, &theme::TOKYO_NIGHT);

    println!("{html}");
    print!("{ansi}");
}
```

To shrink binary size, disable default features and pick only the language group and output modules you need:

```toml
[dependencies]
limn-hl = { version = "0.1", default-features = false, features = ["lang-js", "render"] }
```

Available Cargo features: `all-langs` (enables all six `lang-*` groups), `detect`, `themes`, and `render` (implies `themes`).

### JavaScript / TypeScript

```sh
npm install limn-hl
```

```ts
import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { ansi, html } from "limn-hl/render";
import { githubDark, tokyoNight } from "limn-hl/theme";

const src = "export function hello(name: string) { return `hi ${name}` }\n";
const reg = all();
const detected = detect(src);

const outHtml = html(reg, src, { lang: detected, theme: githubDark });
const outAnsi = ansi(reg, src, detected, tokyoNight);

console.log(outHtml);
process.stdout.write(outAnsi);
```

### Zig

```sh
zig fetch --save git+https://github.com/ekesti/limn
```

```zig
const std = @import("std");
const limn = @import("limn");

pub fn main() !void {
    const alloc = std.heap.smp_allocator;
    const src = "const x = 42;\n";
    const reg = limn.lang.all();
    const detected = limn.detect(src);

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

```sh
zig build -Doptimize=ReleaseFast
# Produces zig-out/include/limn.h, zig-out/lib/liblimn.a, zig-out/lib/liblimn.so
```

```c
#include "limn.h"
#include <stdio.h>
#include <string.h>

int main(void) {
  const char *src = "package main\nfunc main() {}\n";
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

## Rendering

- **HTML:** Inline styles by default, or CSS classes (`Classes: true` / `classes: true`, prefix defaults to `limn`) paired with generated stylesheets (`CSS` / `css`) and CSS custom properties (`CSSVars` / `css_vars` / `cssVars`) for light/dark themes. Supports inline `<code>` snippets and toggling line numbers.
- **ANSI:** 24-bit truecolor terminal output via `ANSI` / `WriteANSI` (`ansi` / `write_ansi` in Rust, `ansi` in JS/TS and Zig, `limn_render_ansi` in C).
- **Tokens:** Use `EachToken` / `Tokenize` and `SplitLines` (matching `snake_case` in Rust, `camelCase` in JS/TS and Zig, and `limn_each_token` / `limn_tokenize` in C) when building custom renderers.

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

## Supported Languages (59)

| Group | Cargo Feature | Languages |
| --- | --- | --- |
| Systems and C-like | `lang-clike` | c, cpp, cs, dart, gleam, glsl, go, groovy, java, kt, php, rs, scala, solidity, sql, swift, wgsl, zig |
| JavaScript and TypeScript | `lang-js` | js, jsx, ts, tsx |
| Scripting | `lang-scripting` | lua, nix, py, r, rb |
| Markup and Docs | `lang-markup` | astro, css, html, md, mermaid, scss, svelte, tex, typst, vue, xml |
| Data and Config | `lang-data` | cmake, graphql, hcl, ini, json, nginx, prisma, proto, toml, yaml |
| Shell and Formats | `lang-shell` | asm, bash, bat, diff, docker, http, log, make, plain, powershell, regex |

<details>
<summary>All 59 canonical names and aliases</summary>

| Language | Aliases | Group |
| --- | --- | --- |
| `asm` | `s`, `nasm`, `assembly` | Shell and Formats |
| `astro` | - | Markup and Docs |
| `bash` | `sh`, `shell`, `zsh`, `fish`, `console` | Shell and Formats |
| `bat` | `cmd`, `batch` | Shell and Formats |
| `c` | `h` | Systems and C-like |
| `cmake` | - | Data and Config |
| `cpp` | `c++`, `cc`, `cxx`, `hpp` | Systems and C-like |
| `cs` | `csharp`, `c#` | Systems and C-like |
| `css` | - | Markup and Docs |
| `dart` | - | Systems and C-like |
| `diff` | `patch` | Shell and Formats |
| `docker` | `dockerfile` | Shell and Formats |
| `gleam` | - | Systems and C-like |
| `glsl` | `vert`, `frag` | Systems and C-like |
| `go` | `golang` | Systems and C-like |
| `graphql` | `gql` | Data and Config |
| `groovy` | `gradle` | Systems and C-like |
| `hcl` | `terraform`, `tf` | Data and Config |
| `html` | `htm` | Markup and Docs |
| `http` | - | Shell and Formats |
| `ini` | `conf`, `cfg`, `properties`, `dotenv`, `env` | Data and Config |
| `java` | - | Systems and C-like |
| `js` | `javascript`, `mjs`, `cjs` | JavaScript and TypeScript |
| `json` | `jsonc`, `json5`, `jsonl`, `ndjson` | Data and Config |
| `jsx` | - | JavaScript and TypeScript |
| `kt` | `kotlin`, `kts` | Systems and C-like |
| `log` | `logs` | Shell and Formats |
| `lua` | - | Scripting |
| `make` | `makefile`, `mk` | Shell and Formats |
| `md` | `markdown` | Markup and Docs |
| `mermaid` | `mmd` | Markup and Docs |
| `nginx` | `nginxconf` | Data and Config |
| `nix` | - | Scripting |
| `php` | - | Systems and C-like |
| `plain` | `text`, `txt` | Shell and Formats |
| `powershell` | `ps1`, `pwsh` | Shell and Formats |
| `prisma` | - | Data and Config |
| `proto` | `protobuf` | Data and Config |
| `py` | `python`, `python3` | Scripting |
| `r` | - | Scripting |
| `rb` | `ruby` | Scripting |
| `regex` | `regexp` | Shell and Formats |
| `rs` | `rust` | Systems and C-like |
| `scala` | `sc` | Systems and C-like |
| `scss` | `sass`, `less` | Markup and Docs |
| `solidity` | `sol` | Systems and C-like |
| `sql` | `postgres`, `postgresql`, `sqlite`, `mysql` | Systems and C-like |
| `svelte` | - | Markup and Docs |
| `swift` | - | Systems and C-like |
| `tex` | `latex` | Markup and Docs |
| `toml` | - | Data and Config |
| `ts` | `typescript`, `mts`, `cts` | JavaScript and TypeScript |
| `tsx` | - | JavaScript and TypeScript |
| `typst` | `typ` | Markup and Docs |
| `vue` | - | Markup and Docs |
| `wgsl` | - | Systems and C-like |
| `xml` | `svg`, `plist` | Markup and Docs |
| `yaml` | `yml` | Data and Config |
| `zig` | - | Systems and C-like |

</details>

## Built-in Themes (26)

| Family | Light | Dark |
| --- | --- | --- |
| Built-in | default | dark |
| Atom One | one-light | atom-dark |
| Catppuccin | catppuccin-latte | catppuccin-mocha |
| Everforest | everforest-light | everforest-dark |
| Geist | geist-light | geist-dark |
| GitHub | github-light | github-dark, github-dim |
| Gruvbox | gruvbox-light | gruvbox-dark |
| Solarized | solarized-light | solarized-dark |
| VS Code Modern | vscode-light-modern | vscode-dark-modern |
| Dark-only | - | dracula, monokai, night-owl, nord, tokyo-night, [undefined-theme](https://github.com/so1ve/nix-config/blob/main/dotfiles/nvim/colors/undefined.lua), vesper |

Kebab-case theme names map mechanically to each target's naming convention (`tokyo-night` becomes `theme.TokyoNight` in Go, `theme::TOKYO_NIGHT` in Rust, `tokyoNight` in JS/TS, and `theme.tokyo_night` in Zig; `default` becomes `defaultTheme` in JS/TS and `theme.default_theme` in Zig; C uses kebab-case theme names directly).

## Benchmarks

Measured on AMD Ryzen 7 PRO 8840HS (Linux `7.3.6` x86_64) across four ~3-4 KB source files in [`bench/corpus`](bench/corpus) (`sample.go` 3,343 B, `sample.js` 3,637 B, `sample.rs` 3,788 B, `sample.json` 2,965 B). Higher is better.

### `limn` Tokenization Throughput

| Target | `sample.go` | `sample.js` | `sample.rs` | `sample.json` |
| --- | ---: | ---: | ---: | ---: |
| Zig (`0.17.1`, `ReleaseFast`) | 689.04 MB/s | 409.41 MB/s | 595.00 MB/s | 915.29 MB/s |
| Rust (`1.102.0-nightly`, `--release`) | 581.56 MB/s | 369.93 MB/s | 571.53 MB/s | 955.30 MB/s |
| Go (`go1.27.3`) | 501.12 MB/s | 350.58 MB/s | 451.02 MB/s | 769.45 MB/s |
| JS / TS (`Node.js v24.22.2`) | 112.90 MB/s | 53.18 MB/s | 87.56 MB/s | 168.45 MB/s |

### End-to-End HTML Highlighting vs. Ecosystem Libraries

| Ecosystem | Library | `sample.go` | `sample.js` | `sample.rs` | `sample.json` | Speedup |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Go | **limn** | **192.70 MB/s** | **154.47 MB/s** | **171.46 MB/s** | **222.62 MB/s** | baseline |
| Go | Chroma (`v2.27.0`) | 0.91 MB/s | 1.03 MB/s | 0.82 MB/s | 2.59 MB/s | 86x to 212x slower |
| Rust | **limn** | **258.65 MB/s** | **186.03 MB/s** | **236.60 MB/s** | **330.63 MB/s** | baseline |
| Rust | syntect (`5.3.0`, `onig`) | 2.39 MB/s | 0.94 MB/s | 1.86 MB/s | 4.50 MB/s | 73x to 198x slower |
| Node.js | **limn** | **70.08 MB/s** | **28.76 MB/s** | **61.48 MB/s** | **90.32 MB/s** | baseline |
| Node.js | Prism (`1.30.0`) | 14.75 MB/s | 5.47 MB/s | 9.85 MB/s | 14.70 MB/s | 4.8x to 6.2x slower |
| Node.js | highlight.js (`11.12.0`) | 13.50 MB/s | 3.26 MB/s | 9.42 MB/s | 3.54 MB/s | 5.2x to 25.5x slower |
| Node.js | Shiki (`4.6.0`) | 0.58 MB/s | 0.43 MB/s | 0.63 MB/s | 1.40 MB/s | 65x to 121x slower |

- **Methodology:** All grammars, themes, and highlighters are initialized once before warmup (`8` iterations) and timed over at least `500 ms` per case (`bench/go`, `bench/rust`, `bench/js`, `bench/zig`). `limn`, Chroma, syntect, and Shiki emit inline styles (no line numbers); Prism and highlight.js emit CSS class spans.
- **Fairness note:** `limn` uses hand-written lexical scanners for speed and zero dependencies, whereas TextMate engines such as `syntect` and `Shiki` evaluate full TextMate scopes at higher startup and runtime cost.
- **Reproduce:** Install the JS comparison dependencies (`cd bench/js && npm install`, or `bun install`) and run `just bench-compare`. Run `just bench` for per-target microbenchmarks.

## Scope

`limn` handles lexical highlighting accurately: strings, escapes, comments, regexes, template interpolations, and embedded languages such as `<script>`/`<style>` in HTML or fenced code blocks in Markdown. It is not an AST parser or semantic highlighter, so use Tree-sitter or Shiki when full syntactic or semantic analysis is required.

## License

[MIT](LICENSE). Made by [Ray](https://github.com/so1ve) & [Ekesti Labs](https://github.com/ekesti) with ♥️
