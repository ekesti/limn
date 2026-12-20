+++
title = "Benchmarks"
nav_title = "Benchmarks"
description = "Tokenization throughput, end-to-end HTML comparison, and bundle/binary sizes across Go, Rust, JS/TS, Zig, and C99."
layout = "landing"
+++

# limn Benchmarks

Measured on AMD Ryzen 7 PRO 8840HS (`Linux 7.3.6 x86_64`) across four ~3-4 KB source files in [`bench/corpus`](https://github.com/ekesti/limn/tree/main/bench/corpus). Higher is better for throughput; lower is better for size. [Methodology and reproduction ↓](#methodology)

## End-to-End HTML vs. Ecosystem Libraries

Switch between `Linear` and `Log` scale to inspect both raw throughput headroom and sub-20 MB/s libraries (`Prism`, `highlight.js`, `syntect`, `Chroma`, `Shiki`).

::benchmark
+++
source = "benchmarks/html.json"
highlight = ["limn-rust", "limn-go", "limn-js"]
colors = { "limn-rust" = "accent", "limn-go" = "blue", "limn-js" = "green" }
details = "#methodology"
default_size = "corpus"
default_scale = "linear"
+++
::

::benchmark-table
+++
source = "benchmarks/html.json"
section = "metrics"
colors = { "limn-rust" = "accent", "limn-go" = "blue", "limn-js" = "green" }
default_size = "corpus"
+++
::

- **Go:** `limn` (`140.6` to `223.2 MB/s`) runs `75x` to `192x` faster than Chroma (`v2.27.0`).
- **Rust:** `limn` (`192.7` to `331.3 MB/s`) runs `66x` to `189x` faster than syntect (`5.3.0`, `onig`).
- **Node.js:** `limn` (`48.1` to `91.0 MB/s`) runs `5.2x` to `7.9x` faster than Prism (`1.30.0`), `5.8x` to `21.7x` faster than highlight.js (`11.12.0`), and `58x` to `128x` faster than Shiki (`4.6.0`).

## `limn` Raw Tokenization Throughput

Bytecode VM tokenization throughput without HTML string formatting across Zig (`0.17.1`, `ReleaseFast`), Rust (`1.102.0-nightly`, `--release`), Go (`go1.27.3`), and Node.js (`v24.22.2`).

::benchmark
+++
source = "benchmarks/tokenize.json"
highlight = ["zig", "rust"]
colors = { zig = "accent", rust = "purple", go = "blue", js = "green" }
default_size = "corpus"
controls = false
+++
::

::benchmark-table
+++
source = "benchmarks/tokenize.json"
section = "metrics"
colors = { zig = "accent", rust = "purple", go = "blue", js = "green" }
default_size = "corpus"
+++
::

## Bundle and Binary Sizes

JavaScript browser bundles measured with `bun build --minify --target browser` and gzip level 9; Go and Rust native deltas measured as stripped release binary increase over a minimal `main` (all 183 built-in languages):

| Target / Configuration | Minified / Native | Gzipped |
| --- | ---: | ---: |
| JS: single language (`ts`) + HTML renderer + 1 theme | 55.7 KB | 21.5 KB |
| JS: all 183 languages + HTML and ANSI renderers + 25 themes | 348.8 KB | 140.7 KB |
| JS: offline detector (`limn-hl/detect`) | 140.7 KB | 95.2 KB |
| JS: full bundle (all 183 languages + 25 themes + HTML and ANSI renderers + detect) | 489.2 KB | 236.3 KB |
| Go: single language (`lang.TS()`) + HTML renderer + 1 theme (`-s -w` delta) | +188 KB | - |
| Go: all 183 languages + 25 themes + HTML renderer + detect (`-s -w` delta) | +604 KB | - |
| Rust: single language (`lang::ts()`) + HTML renderer + 1 theme (LTO, `opt-level = "z"`, stripped delta) | +139 KB | - |
| Rust: all 183 languages + 25 themes + HTML renderer + detect (LTO, `opt-level = "z"`, stripped delta) | +602 KB | - |
| Native detector table (Go / Rust / Zig `.rodata`, 0 allocs) | 127.7 KB | - |
| Zig C99 shared library (`liblimn.so`, `ReleaseSmall`, stripped, all 183 languages + themes + detect) | 1.14 MB | - |
| Zig C99 shared library (`liblimn.so`, `ReleaseFast`, stripped, all 183 languages + themes + detect) | 1.21 MB | - |
| Zig C99 static library (`liblimn.a`, `ReleaseSmall`, all 183 languages + themes + detect) | 1.17 MB | - |

## Methodology and Reproduction {#methodology}

::benchmark-meta
+++
source = "benchmarks/html.json"
colors = { "limn-rust" = "accent", "limn-go" = "blue", "limn-js" = "green" }
+++
::

All grammars, themes, and highlighters are initialized once before warmup (`8` iterations) and timed over at least `500 ms` per case (`bench/go`, `bench/rust`, `bench/js`, `bench/zig`). `limn`, Chroma, syntect, and Shiki emit inline styles without line numbers; Prism and highlight.js emit CSS class spans.

`limn` executes a lexical bytecode scanner VM ([Bytecode VM Architecture](/reference/vm)), whereas TextMate engines such as `syntect` and `Shiki` evaluate full TextMate grammars at higher startup and runtime cost.

```sh
(cd bench/js && npm install)
just bench-compare   # end-to-end HTML comparison
just bench           # per-target microbenchmarks
```
