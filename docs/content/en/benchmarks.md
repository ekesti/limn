+++
title = "Benchmarks"
nav_title = "Benchmarks"
description = "Tokenization throughput, end-to-end HTML comparison, and bundle/binary sizes across Go, Rust, JS/TS, Zig, and C99."
+++

# Benchmarks and Sizes

Measured on AMD Ryzen 7 PRO 8840HS (Linux `7.3.6` x86_64) across four ~3-4 KB source files in [`bench/corpus`](https://github.com/ekesti/limn/tree/main/bench/corpus):

- `sample.go` (3,343 B)
- `sample.js` (3,637 B)
- `sample.rs` (3,788 B)
- `sample.json` (2,965 B)

Higher is better for throughput; lower is better for size.

## `limn` Tokenization Throughput

| Target | `sample.go` | `sample.js` | `sample.rs` | `sample.json` |
| --- | ---: | ---: | ---: | ---: |
| Zig (`0.17.1`, `ReleaseFast`) | 744.44 MB/s | 366.19 MB/s | 591.54 MB/s | 1042.47 MB/s |
| Rust (`1.102.0-nightly`, `--release`) | 705.09 MB/s | 367.08 MB/s | 606.28 MB/s | 931.80 MB/s |
| Go (`go1.27.3`) | 593.02 MB/s | 291.42 MB/s | 488.65 MB/s | 739.34 MB/s |
| JS / TS (`Node.js v24.22.2`) | 155.66 MB/s | 66.94 MB/s | 111.19 MB/s | 158.43 MB/s |

## End-to-End HTML Highlighting vs. Ecosystem Libraries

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

## Methodology and Reproduction

All grammars, themes, and highlighters are initialized once before warmup (`8` iterations) and timed over at least `500 ms` per case (`bench/go`, `bench/rust`, `bench/js`, `bench/zig`). `limn`, Chroma, syntect, and Shiki emit inline styles without line numbers; Prism and highlight.js emit CSS class spans.

`limn` executes a lexical bytecode scanner VM ([Bytecode VM Architecture](/reference/vm)), whereas TextMate engines such as `syntect` and `Shiki` evaluate full TextMate grammars at higher startup and runtime cost.

To reproduce:

```sh
(cd bench/js && npm install)
just bench-compare   # end-to-end HTML comparison
just bench           # per-target microbenchmarks
```
