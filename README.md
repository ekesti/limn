# limn

[![CI](https://github.com/ekesti/limn/actions/workflows/ci.yml/badge.svg)](https://github.com/ekesti/limn/actions/workflows/ci.yml)
[![Go Reference](https://pkg.go.dev/badge/github.com/ekesti/limn.svg)](https://pkg.go.dev/github.com/ekesti/limn)
[![crates.io](https://img.shields.io/crates/v/limn-hl.svg)](https://crates.io/crates/limn-hl)
[![npm](https://img.shields.io/npm/v/limn-hl.svg)](https://www.npmjs.com/package/limn-hl)

Zero-dependency, synchronous syntax highlighter with native runtimes for Go, Rust, JS/TS, Zig, and C. Grammars are defined once declaratively and compiled into bytecode tables for a shared scanner VM, paired with built-in language detection, HTML, and 24-bit ANSI output.

| Target | Package | Notes |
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
reg := lang.All()
detected := limn.Detect(src)

html := render.HTML(reg, src, render.HTMLOptions{
	Lang:  detected,
	Theme: &theme.TokyoNight,
})
ansi := render.ANSI(reg, src, detected, &theme.TokyoNight)
```

### Rust

```sh
cargo add limn-hl
```

```rust
let reg = limn::lang::all();
let detected = limn::detect(src);

let html = limn::render::html(
    reg,
    src,
    limn::render::HtmlOptions {
        lang: detected,
        theme: Some(&limn::theme::TOKYO_NIGHT),
        ..Default::default()
    },
);
let ansi = limn::render::ansi(reg, src, detected, &limn::theme::TOKYO_NIGHT);
```

To shrink binary size, disable default features and pick only what you need (`all-langs` or individual `lang-*` groups, `detect`, `themes`, `render`):

```toml
[dependencies]
limn-hl = { version = "0.1", default-features = false, features = ["lang-js", "render"] }
```

### JavaScript / TypeScript

```sh
npm install limn-hl
```

```ts
import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { ansi, html } from "limn-hl/render";
import { githubDark, tokyoNight } from "limn-hl/theme";

const reg = all();
const detected = detect(src);

const outHtml = html(reg, src, { lang: detected, theme: githubDark });
const outAnsi = ansi(reg, src, detected, tokyoNight);
```

<details>
<summary>Zig, C, and CLI</summary>

### Zig

```sh
zig fetch --save git+https://github.com/ekesti/limn
```

```zig
const reg = limn.lang.all();
const detected = limn.detect(src);

const html = try limn.render.html(alloc, reg, src, .{
    .lang = detected,
    .theme = &limn.theme.tokyo_night,
});
defer alloc.free(html);

const ansi = try limn.render.ansi(alloc, reg, src, detected, &limn.theme.tokyo_night);
defer alloc.free(ansi);
```

### C

```sh
zig build -Doptimize=ReleaseFast
# Produces zig-out/include/limn.h, zig-out/lib/liblimn.a, zig-out/lib/liblimn.so
```

```c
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

</details>

## Language Detection

`Detect` combines fast paths for shebangs and unambiguous headers with a compact (~59 KB) sparse `int8` linear classifier trained against `limn`'s own tokenizers. It runs in a single pass over at most 4 KB with zero heap allocations in Go, Rust, and Zig, reaching ~89% exact accuracy and ~96.6% highlight equivalence on a 19k repo-disjoint test set across all 59 languages.

When using a subset `Registry` (for example with selective Rust Cargo features or tree-shaken JS imports), call `DetectIn` to restrict predictions to the grammars registered in that registry plus `plain`.

## Rendering and API

| Operation | Go | Rust | JS / TS | Zig | C |
| --- | --- | --- | --- | --- | --- |
| Detect | `limn.Detect` | `limn::detect` | `detect` (`limn-hl/detect`) | `limn.detect` | `limn_detect` |
| Detect (scoped) | `limn.DetectIn` | `limn::detect_in` | `detectIn` (`limn-hl/detect`) | `limn.detectIn` | - |
| Tokenize | `EachToken` / `Tokenize` | `each_token` / `tokenize` | `eachToken` / `tokenize` | `eachToken` / `tokenize` | `limn_each_token` / `limn_tokenize` |
| HTML | `render.HTML` | `render::html` | `html` (`limn-hl/render`) | `render.html` | `limn_render_html` |
| ANSI (24-bit) | `render.ANSI` / `WriteANSI` | `render::ansi` / `write_ansi` | `ansi` (`limn-hl/render`) | `render.ansi` | `limn_render_ansi` |

HTML rendering emits inline styles by default. Enable `Classes` / `classes` (default prefix `limn`) to emit class spans paired with generated stylesheets (`CSS` / `css`) or CSS custom properties (`CSSVars` / `css_vars` / `cssVars`) for light/dark themes. Inline `<code>` mode and line-number toggles are also supported. Use `SplitLines` (`split_lines` / `splitLines`) with the token API when building custom renderers.

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

## Benchmarks

Measured on AMD Ryzen 7 PRO 8840HS (Linux `7.3.6` x86_64) across four ~3-4 KB source files in [`bench/corpus`](bench/corpus) (`sample.go` 3,343 B, `sample.js` 3,637 B, `sample.rs` 3,788 B, `sample.json` 2,965 B). Higher is better.

### `limn` Tokenization Throughput

| Target | `sample.go` | `sample.js` | `sample.rs` | `sample.json` |
| --- | ---: | ---: | ---: | ---: |
| Zig (`0.17.1`, `ReleaseFast`) | 744.44 MB/s | 366.19 MB/s | 591.54 MB/s | 1042.47 MB/s |
| Rust (`1.102.0-nightly`, `--release`) | 705.09 MB/s | 367.08 MB/s | 606.28 MB/s | 931.80 MB/s |
| Go (`go1.27.3`) | 593.02 MB/s | 291.42 MB/s | 488.65 MB/s | 739.34 MB/s |
| JS / TS (`Node.js v24.22.2`) | 155.66 MB/s | 66.94 MB/s | 111.19 MB/s | 158.43 MB/s |

### End-to-End HTML Highlighting vs. Ecosystem Libraries

| Ecosystem | Library | `sample.go` | `sample.js` | `sample.rs` | `sample.json` | Speedup |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Go | **limn** | **195.81 MB/s** | **140.61 MB/s** | **182.04 MB/s** | **223.23 MB/s** | baseline |
| Go | Chroma (`v2.27.0`) | 1.02 MB/s | 1.20 MB/s | 0.95 MB/s | 2.99 MB/s | 75x to 192x slower |
| Rust | **limn** | **282.16 MB/s** | **192.72 MB/s** | **242.79 MB/s** | **331.27 MB/s** | baseline |
| Rust | syntect (`5.3.0`, `onig`) | 2.54 MB/s | 1.02 MB/s | 2.05 MB/s | 5.00 MB/s | 66x to 189x slower |
| Node.js | **limn** | **87.28 MB/s** | **48.08 MB/s** | **70.28 MB/s** | **91.01 MB/s** | baseline |
| Node.js | Prism (`1.30.0`) | 16.81 MB/s | 6.08 MB/s | 10.97 MB/s | 16.96 MB/s | 5.2x to 7.9x slower |
| Node.js | highlight.js (`11.12.0`) | 15.08 MB/s | 3.40 MB/s | 10.39 MB/s | 4.19 MB/s | 5.8x to 21.7x slower |
| Node.js | Shiki (`4.6.0`) | 0.68 MB/s | 0.49 MB/s | 0.72 MB/s | 1.56 MB/s | 58x to 128x slower |

All grammars, themes, and highlighters are initialized once before warmup (`8` iterations) and timed over at least `500 ms` per case (`bench/go`, `bench/rust`, `bench/js`, `bench/zig`). `limn`, Chroma, syntect, and Shiki emit inline styles (no line numbers); Prism and highlight.js emit CSS class spans. Note that `limn` runs a lexical bytecode scanner VM ([`docs/vm.md`](docs/vm.md)), whereas TextMate engines such as `syntect` and `Shiki` evaluate full TextMate grammars at higher startup and runtime cost. To reproduce, run `cd bench/js && npm install` followed by `just bench-compare` (or `just bench` for per-target microbenchmarks).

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

Kebab-case theme names map to each target's naming convention (`tokyo-night` becomes `theme.TokyoNight` in Go, `theme::TOKYO_NIGHT` in Rust, `tokyoNight` in JS/TS, and `theme.tokyo_night` in Zig; `default` becomes `defaultTheme` in JS/TS and `theme.default_theme` in Zig; C uses kebab-case names directly).

## Architecture

Language grammars and the detection model live once under [`grammars/`](grammars), and color palettes live under [`themes/`](themes). The compiler in [`tools/compiler/`](tools/compiler) emits bytecode tables, 256-byte dispatch tables, and sorted `int8` detection tables for Go, Rust, JS/TS, and Zig, executed by native runtimes with no per-language parsers. See [`docs/vm.md`](docs/vm.md) for the VM instruction set and wire format, and [`tools/detect/README.md`](tools/detect/README.md) for the offline detector training toolchain.

Adding a new language requires no runtime changes:

1. Define a declarative `LangSpec` in [`grammars/`](grammars).
2. Add training data and update [`grammars/detect_model.json`](grammars/detect_model.json) via [`tools/detect/`](tools/detect).
3. Run `just gen` to regenerate bytecode, registry, and detection tables for all targets.
4. Add a golden fixture in [`fixtures/tokens/`](fixtures/tokens) and run `just check`.

## Scope

`limn` performs lexical highlighting (strings, escapes, comments, regexes, template interpolations, and embedded languages such as `<script>`/`<style>` in HTML or fenced blocks in Markdown). Use Tree-sitter or Shiki when AST or semantic analysis is required. Likewise, `Detect` is optimized to choose a language that highlights accurately rather than act as a strict dialect classifier on ambiguous snippets.

## License

[MIT](LICENSE). Made by [Ray](https://github.com/so1ve) & [Ekesti Labs](https://github.com/ekesti) with ♥️
