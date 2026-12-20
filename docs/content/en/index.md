+++
title = "limn: Fast, Zero-Dependency Syntax Highlighter"
nav_title = "Home"
description = "Fast, zero-dependency, synchronous lexical syntax highlighter for Go, Rust, JS/TS, Zig, and C99."
layout = "landing"
+++

::::hero
+++
title = "Fast, synchronous\nsyntax highlighting"
lead = "One shared grammar spec compiled into zero-dependency bytecode runtimes for Go, Rust, JS/TS, Zig, and C99. Identical tokens, 183 languages, 25 themes, and 48 to 330 MB/s HTML output."
install = "go get ekesti.dev/limn"
actions = [
  { label = "Read the docs", to = "/overview" },
  { label = "Live playground", to = "https://limn.ekesti.dev/playground" },
]
+++

::blueprint
+++
label = "limn compiles declarative grammar specs, themes, and detection tables into compact V2 bytecode run by identical native scanner VMs across Go, Rust, JS/TS, Zig, and C99."
grid = [34, 22]
projection = "iso"
origin = [10, 14]
parts = [
  { id = "out", at = [0, 0], size = [8, 8], z = 0, label = "HTML · ANSI · Tokens", fill = "solid" },
  { id = "vm", at = [0, 0], size = [8, 8], z = 3, label = "5 native runtimes", accent = true },
  { id = "bc", at = [0, 0], size = [8, 8], z = 6, label = "V2 bytecode + pools", fill = "hatch" },
  { id = "comp", at = [0, 0], size = [8, 8], z = 9, label = "Compiler, FIRST", fill = "grid" },
  { id = "dsl", at = [0, 0], size = [8, 8], z = 12, label = "183 grammar specs" },
]
wires = [
  { from = "dsl", to = "comp", at = [4, 4], style = "signal" },
  { from = "comp", to = "bc", at = [4, 4], style = "signal" },
  { from = "bc", to = "vm", at = [4, 4], style = "signal" },
  { from = "vm", to = "out", at = [4, 4], style = "signal" },
]
notes = [
  { to = "dsl", at = [20, 4], text = "Declarative TS DSL + 25 themes" },
  { to = "comp", at = [20, 7], text = "Static FIRST-byte inference and linting" },
  { to = "bc", at = [20, 10], text = "11 feature-group pools, tree-shakeable" },
  { to = "vm", at = [20, 13], text = "Go, Rust, JS/TS, Zig, and C99 ABI" },
  { to = "out", at = [20, 16], text = "Zero-copy streaming and checkpoints" },
]
dims = [
  { from = [0.8, 4], to = [0.8, 17], label = "bit-identical tokens everywhere", offset = 0 },
]
+++
::

::::

::::chapter
+++
title = "Synchronous everywhere,\nzero runtime deps"
lead = "Highlight HTML or 24-bit ANSI, detect languages offline, stream zero-copy tokens, or resume incrementally from line checkpoints across every target."
columns = 2
+++

```ts [TypeScript (140.7 KB gz all 183 langs)]
import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { HtmlRenderer } from "limn-hl/render";
import { tokyoNight } from "limn-hl/theme";

const html = new HtmlRenderer({ theme: tokyoNight })
  .highlight(all(), src, detect(src));
```

```go [Go (+604 KB delta all 183 langs)]
reg := lang.All()
html := render.NewHTML(render.HTMLOptions{
	Theme: &theme.TokyoNight,
}).Highlight(reg, src, limn.Detect(src))
```

```rust [Rust (up to 331 MB/s HTML)]
let reg = limn::lang::all();
let html = limn::render::HtmlRenderer::new(limn::render::HtmlOptions {
    theme: Some(&limn::theme::TOKYO_NIGHT),
    ..Default::default()
}).highlight(reg, src, limn::detect(src));
```

```zig [Zig (up to 1.04 GB/s tokenize)]
const reg = limn.lang.all();
const r = limn.render.HtmlRenderer.init(.{ .theme = &limn.theme.tokyo_night });
const html = try r.highlight(alloc, reg, src, limn.detect(src));
defer alloc.free(html);
```

::::

::::chapter
+++
title = "One spec, five targets,\nidentical tokens"
lead = "There are no handwritten language parsers in any runtime. A single TypeScript grammar compiler emits compact bytecode pools and offline detection tables verified against shared token snapshots across every ecosystem."
+++

::blueprint
+++
label = "Shared grammar specs, themes, and the offline detector model compile into Go, Rust, JS/TS, Zig, and C99 libraries that produce identical tokens."
grid = [56, 17]
parts = [
  { id = "lang", at = [0.5, 1.5], size = [10, 3.2], label = "syntax/langs/*", note = "183 languages" },
  { id = "theme", at = [0.5, 6.5], size = [10, 3.2], label = "themes/index.ts", note = "25 themes" },
  { id = "det", at = [0.5, 11.5], size = [10, 3.2], label = "detect model", note = "FNV-1a L2 tables" },
  { id = "comp", at = [15, 5.2], size = [11.5, 6], label = "limn compiler", note = "lower + V2 bytecode", fill = "solid" },
  { id = "go", at = [31.5, 0.8], size = [11, 2.7], label = "Go", note = "ekesti.dev/limn" },
  { id = "rs", at = [31.5, 4.1], size = [11, 2.7], label = "Rust", note = "limn-hl crate" },
  { id = "js", at = [31.5, 7.4], size = [11, 2.7], label = "JS / TS", note = "140.7 KB gz all", accent = true },
  { id = "zig", at = [31.5, 10.7], size = [11, 2.7], label = "Zig", note = "comptime .rodata" },
  { id = "c", at = [31.5, 14.0], size = [11, 2.7], label = "C99 ABI", note = "liblimn + limn.h", fill = "hatch" },
  { id = "snap", at = [45.5, 5.2], size = [10, 6], label = "Parity check", note = "shared snapshots" },
]
wires = [
  { from = "lang.e", to = "comp.w" },
  { from = "theme.e", to = "comp.w" },
  { from = "det.e", to = "comp.w" },
  { from = "comp.e", to = "go.w", style = "signal" },
  { from = "comp.e", to = "rs.w", style = "signal" },
  { from = "comp.e", to = "js.w", style = "signal" },
  { from = "comp.e", to = "zig.w", style = "signal" },
  { from = "comp.e", to = "c.w", style = "signal" },
  { from = "go.e", to = "snap.w", arrow = false },
  { from = "rs.e", to = "snap.w", arrow = false },
  { from = "js.e", to = "snap.w", arrow = false },
  { from = "zig.e", to = "snap.w", arrow = false },
  { from = "c.e", to = "snap.w", arrow = false },
]
+++
::

::::

::::chapter
+++
title = "Start reading"
+++

::directory
+++
items = [
  { icon = "rocket", title = "Usage", text = "Examples for Go, Rust, JS/TS, Zig, C, and CLI, checkpoints, themes, and custom grammars.", to = "/guides/usage" },
  { icon = "puzzle", title = "Integrations", text = "Adapters for rehype, markdown-it, marked, goldmark, Ratatui, pulldown-cmark, React, and Vue.", to = "/guides/integrations" },
  { icon = "languages", title = "Languages and Themes", text = "All 183 built-in languages, aliases, Cargo feature groups, and 25 themes.", to = "/reference/languages" },
  { icon = "gauge", title = "Benchmarks", text = "Tokenization up to 1 GB/s, HTML throughput comparisons, and bundle sizes.", to = "/benchmarks" },
  { icon = "cpu", title = "Bytecode VM", text = "Compiler pipeline, V2 bytecode format, 28-op PatOp micro-VM, and offline detection.", to = "/reference/vm" },
  { icon = "sparkles", title = "Live Playground", text = "Try all 183 languages, 25 themes, and auto-detection in your browser.", to = "https://limn.ekesti.dev/playground" },
]
+++
::

::::
