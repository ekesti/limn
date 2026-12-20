+++
title = "limn Overview"
nav_title = "Overview"
description = "Fast, zero-dependency, synchronous lexical syntax highlighter across Go, Rust, JS/TS, Zig, and C99."
+++

# limn Overview

`limn` is a fast, zero-dependency, synchronous lexical syntax highlighter :badge[Zero dependencies]{variant="accent"} :badge[183 languages]{variant="info"} :badge[25 themes]{variant="success"}. Try it live in the [online playground](https://limn.ekesti.dev/playground).

One shared grammar spec compiles into native bytecode VMs for Go, Rust, JS/TS, Zig, and C99, producing identical tokens across every target at 48 to 330 MB/s end-to-end HTML throughput (140.7 KB gzipped JS for all 183 languages and 25 themes).

## Quick example

::code-group

```ts [TypeScript]
import { detect } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { HtmlRenderer } from "limn-hl/render";
import { tokyoNight } from "limn-hl/theme";

const src = `export const greet = (name: string) => \`hi \${name}\`;\n`;
const html = new HtmlRenderer({ theme: tokyoNight }).highlight(all(), src, detect(src));
```

```go [Go]
reg := lang.All()
html := render.NewHTML(render.HTMLOptions{Theme: &theme.TokyoNight}).
	Highlight(reg, src, limn.Detect(src))
```

```rust [Rust]
let reg = limn::lang::all();
let renderer = limn::render::HtmlRenderer::new(limn::render::HtmlOptions {
    theme: Some(&limn::theme::TOKYO_NIGHT),
    ..Default::default()
});
let html = renderer.highlight(reg, src, limn::detect(src));
```

```zig [Zig]
const reg = limn.lang.all();
const r = limn.render.HtmlRenderer.init(.{ .theme = &limn.theme.tokyo_night });
const html = try r.highlight(alloc, reg, src, limn.detect(src));
defer alloc.free(html);
```

::

::callout
+++
type = "note"
title = "Lexical scope"
+++
`limn` is a lexical highlighter. It does not build an AST or resolve symbols across scopes; use Tree-sitter or Shiki when you need semantic highlighting or VS Code TextMate scope parity.
::

## Install

| Target | Install | Integrations |
| --- | --- | --- |
| Go | `go get ekesti.dev/limn` | [`goldmarklimn`](/guides/integrations#goldmarklimn) |
| Rust | `cargo add limn-hl` | [`limn-ratatui`](/guides/integrations#limn-ratatui), [`limn-pulldown-cmark`](/guides/integrations#limn-pulldown-cmark) |
| JS / TS | `npm install limn-hl` | [`@limn-hl/rehype`](/guides/integrations#limn-hlrehype), [`@limn-hl/markdown-it`](/guides/integrations#limn-hlmarkdown-it), [`@limn-hl/marked`](/guides/integrations#limn-hlmarked) |
| Zig | `zig fetch --save git+https://github.com/ekesti/limn` | - |
| C99 | [GitHub Releases](https://github.com/ekesti/limn/releases) (`liblimn` + `limn.h`) | - |
| CLI | `go install ekesti.dev/limn/cmd/limn@latest` | - |

## Documentation tracks

:::cards{cols=2}
::card{title="Usage" href="/guides/usage" badge="Start" description="Full Go, Rust, JS/TS, Zig, C, and CLI examples, incremental checkpoints, HTML/CSS styling, custom themes, and custom grammars."}
::
::card{title="Framework Integrations" href="/guides/integrations" badge="Adapters" description="Official adapters for rehype, markdown-it, marked, goldmark, Ratatui, pulldown-cmark, plus React and Vue recipes."}
::
::card{title="Languages and Themes" href="/reference/languages" badge="Catalog" description="All 183 languages, canonical names, aliases, Cargo feature groups, and 25 built-in themes."}
::
::card{title="Benchmarks" href="/benchmarks" badge="Perf" description="Tokenization throughput up to 1 GB/s, HTML comparison vs Chroma/syntect/Prism/highlight.js/Shiki, and bundle sizes."}
::
::card{title="Bytecode VM Architecture" href="/reference/vm" badge="Internals" description="Declarative DSL, FIRST-byte inference, V2 bytecode format, 28-op PatOp micro-VM, and offline detection."}
::
:::
