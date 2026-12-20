![header](https://raw.githubusercontent.com/ekesti/limn/main/assets/og.png)

### limn

[![Docs](https://img.shields.io/badge/docs-limn.ekesti.dev-5da994)](https://limn.ekesti.dev)
[![Playground](https://img.shields.io/badge/playground-live-5da994)](https://limn.ekesti.dev/playground)
[![CI](https://github.com/ekesti/limn/actions/workflows/ci.yml/badge.svg)](https://github.com/ekesti/limn/actions/workflows/ci.yml)
[![Go Reference](https://pkg.go.dev/badge/ekesti.dev/limn.svg)](https://pkg.go.dev/ekesti.dev/limn)
[![crates.io](https://img.shields.io/crates/v/limn-hl.svg)](https://crates.io/crates/limn-hl)
[![npm](https://img.shields.io/npm/v/limn-hl.svg)](https://www.npmjs.com/package/limn-hl)

A fast, zero-dependency, synchronous lexical syntax highlighter compiled from one shared grammar spec into native runtimes for Go, Rust, JS/TS, Zig, and C99.

- **Unified:** bit-identical tokens across all five targets, running at 48 to 330 MB/s end-to-end HTML throughput.
- **Self-contained:** 183 built-in languages, 25 themes, offline language detection, HTML and 24-bit ANSI renderers, zero-copy streaming, and line-checkpoint incremental scanning.
- **Compact:** selective imports (`21.5 KB` gz single-language JS, `140.7 KB` gz for all 183 languages and 25 themes).

> [!NOTE]
> `limn` is a lexical highlighter. It does not build an AST or resolve symbols across scopes; use Tree-sitter or Shiki when you need semantic highlighting or VS Code TextMate scope parity.

#### Quick Start

| Target | Install |
| --- | --- |
| Go | `go get ekesti.dev/limn` |
| Rust | `cargo add limn-hl` |
| JS / TS | `npm install limn-hl` |
| Zig | `zig fetch --save git+https://github.com/ekesti/limn` |
| C99 | [GitHub Releases](https://github.com/ekesti/limn/releases) (`liblimn` + `limn.h`) |
| CLI | `go install ekesti.dev/limn/cmd/limn@latest` |

```ts
import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { HtmlRenderer } from "limn-hl/render";
import { tokyoNight } from "limn-hl/theme";

const html = new HtmlRenderer({ theme: tokyoNight }).highlight(all(), src, detect(src));
```

#### Documentation

- [Overview and Usage](https://limn.ekesti.dev/guides/usage): Go, Rust, JS/TS, Zig, C, and CLI examples, streaming, checkpoints, and size tuning
- [Framework Integrations](https://limn.ekesti.dev/guides/integrations): `@limn-hl/rehype`, `@limn-hl/markdown-it`, `@limn-hl/marked`, `goldmarklimn`, `limn-ratatui`, `limn-pulldown-cmark`, React, and Vue
- [Languages and Themes](https://limn.ekesti.dev/reference/languages): all 183 languages, aliases, Cargo feature groups, and 25 themes
- [Benchmarks](https://limn.ekesti.dev/benchmarks): interactive throughput charts, ecosystem comparisons, and bundle/binary sizes
- [Bytecode VM](https://limn.ekesti.dev/reference/vm) · [Live Playground](https://limn.ekesti.dev/playground) · [Contributing](CONTRIBUTING.md)

### License

[MIT](LICENSE). Made by [Ray](https://github.com/so1ve) & [Ekesti Labs](https://github.com/ekesti) with ♥️
