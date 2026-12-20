+++
title = "Framework Integrations"
description = "Official limn adapters for rehype, markdown-it, marked, goldmark, Ratatui, pulldown-cmark, and React/Vue recipes."
+++

# Framework Integrations

Core `limn` packages stay zero-dependency. Official framework adapters live under [`integrations/`](https://github.com/ekesti/limn/tree/main/integrations) as separate packages and modules so you only pull in the frameworks you use.

## Overview

| Ecosystem | Package / Module | Directory | Target Frameworks |
| --- | --- | --- | --- |
| JS / TS | `@limn-hl/rehype` | [`integrations/js/rehype`](https://github.com/ekesti/limn/tree/main/integrations/js/rehype) | unified, MDX, Next.js, Astro, react-markdown, Fumadocs |
| JS / TS | `@limn-hl/markdown-it` | [`integrations/js/markdown-it`](https://github.com/ekesti/limn/tree/main/integrations/js/markdown-it) | markdown-it, VitePress, Slidev |
| JS / TS | `@limn-hl/marked` | [`integrations/js/marked`](https://github.com/ekesti/limn/tree/main/integrations/js/marked) | marked, streaming chat UIs |
| Go | `ekesti.dev/limn/integrations/go/goldmarklimn` | [`integrations/go/goldmarklimn`](https://github.com/ekesti/limn/tree/main/integrations/go/goldmarklimn) | goldmark |
| Rust | `limn-ratatui` | [`integrations/rust/limn-ratatui`](https://github.com/ekesti/limn/tree/main/integrations/rust/limn-ratatui) | Ratatui TUI apps |
| Rust | `limn-pulldown-cmark` | [`integrations/rust/limn-pulldown-cmark`](https://github.com/ekesti/limn/tree/main/integrations/rust/limn-pulldown-cmark) | pulldown-cmark |

## JavaScript / TypeScript

All three JS adapters have zero runtime dependencies and accept `registry` explicitly so bundlers can tree-shake unused languages and omit `limn-hl/detect` unless you pass `detect` or `detectIn`.

### `@limn-hl/rehype`

Highlights `<pre><code>` blocks directly inside HAST via `eachToken` with no HTML string serialization or re-parsing.

```ts
import rehypeLimn from "@limn-hl/rehype";
import { detectIn } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { tokyoNight } from "limn-hl/theme";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

const html = String(
  unified()
    .use(remarkParse)
    .use(remarkRehype)
    .use(rehypeLimn, {
      registry: all(),
      theme: tokyoNight,
      lineNumbers: true,
      detect: detectIn,
    })
    .use(rehypeStringify)
    .processSync(markdown),
);
```

For CSS-class styling instead of inline styles, pass `classes: true` (and optional `classPrefix`) and emit a stylesheet with `css(tokyoNight)` or `cssVars(tokyoNight)` from `limn-hl/render`.

### `@limn-hl/markdown-it`

Hooks `markdown-it`'s `highlight` callback synchronously without double `<pre>` wrapping.

```ts
import markdownItLimn from "@limn-hl/markdown-it";
import { detectIn } from "limn-hl/detect";
import { all } from "limn-hl/lang";
import { tokyoNight } from "limn-hl/theme";
import MarkdownIt from "markdown-it";

const md = new MarkdownIt().use(markdownItLimn, {
  registry: all(),
  theme: tokyoNight,
  detect: detectIn,
});

const html = md.render(markdown);
```

### `@limn-hl/marked`

Synchronous `marked` v13+ extension suited for streaming Markdown rendering. Pass a subset `Registry` to keep browser bundles small.

```ts
import markedLimn from "@limn-hl/marked";
import { Registry } from "limn-hl";
import { detectIn } from "limn-hl/detect";
import { bash, py, ts } from "limn-hl/lang";
import { githubDark } from "limn-hl/theme";
import { Marked } from "marked";

const marked = new Marked(
  markedLimn({
    registry: new Registry([ts(), py(), bash()]),
    theme: githubDark,
    detect: detectIn,
  }),
);

const html = marked.parse(markdown, { async: false });
```

### React / Vue Recipes

For direct UI components without `dangerouslySetInnerHTML` or `v-html`, stream tokens into elements with `eachToken`.

**React:**

```tsx
import { eachToken, type Registry, TokenKind } from "limn-hl";
import type { Theme } from "limn-hl/theme";
import type { ReactNode } from "react";

export function CodeBlock({
  code,
  lang,
  registry,
  theme,
}: {
  code: string;
  lang: string;
  registry: Registry;
  theme: Theme;
}) {
  const nodes: ReactNode[] = [];
  eachToken(code, registry.lookup(lang), registry, (tok) => {
    const text = code.slice(tok.start, tok.end);
    const color = theme.tokens[tok.kind];
    if (!color && tok.kind !== TokenKind.Comment) {
      nodes.push(text);
    } else {
      nodes.push(
        <span
          key={tok.start}
          style={{
            color: color || undefined,
            fontStyle: tok.kind === TokenKind.Comment ? "italic" : undefined,
          }}
        >
          {text}
        </span>,
      );
    }
  });

  return (
    <pre style={{ background: theme.bg, color: theme.fg, overflow: "auto" }}>
      <code>{nodes}</code>
    </pre>
  );
}
```

**Vue:**

```vue
<script setup lang="ts">
import { computed } from "vue";
import { eachToken, type Registry, TokenKind } from "limn-hl";
import type { Theme } from "limn-hl/theme";

const props = defineProps<{
  code: string;
  lang: string;
  registry: Registry;
  theme: Theme;
}>();

const spans = computed(() => {
  const out: { text: string; color?: string; italic: boolean }[] = [];
  eachToken(props.code, props.registry.lookup(props.lang), props.registry, (tok) => {
    out.push({
      text: props.code.slice(tok.start, tok.end),
      color: props.theme.tokens[tok.kind] || undefined,
      italic: tok.kind === TokenKind.Comment,
    });
  });
  return out;
});
</script>

<template>
  <pre :style="{ background: theme.bg, color: theme.fg, overflow: 'auto' }"><code><span
    v-for="(s, i) in spans"
    :key="i"
    :style="{ color: s.color, fontStyle: s.italic ? 'italic' : undefined }"
  >{{ s.text }}</span></code></pre>
</template>
```

## Go

### `goldmarklimn`

Separate Go module under [`integrations/go/goldmarklimn`](https://github.com/ekesti/limn/tree/main/integrations/go/goldmarklimn) that registers a concurrent-safe `goldmark` fenced code block renderer.

```go
package main

import (
	"bytes"
	"fmt"

	goldmarklimn "ekesti.dev/limn/integrations/go/goldmarklimn"
	"ekesti.dev/limn/render"
	"ekesti.dev/limn/theme"
	"github.com/yuin/goldmark"
)

func main() {
	md := goldmark.New(
		goldmark.WithExtensions(
			goldmarklimn.New(goldmarklimn.Options{
				HTML: render.HTMLOptions{
					Theme:       &theme.TokyoNight,
					LineNumbers: true,
				},
				AutoDetect: true,
			}),
		),
	)

	var out bytes.Buffer
	_ = md.Convert([]byte("```go\npackage main\nfunc main() {}\n```\n"), &out)
	fmt.Print(out.String())
}
```

Set `Options.Registry` to restrict loaded languages, `Options.HTML.Classes = true` for CSS-class output, or `Options.Priority` to change the `goldmark` node renderer priority (default `200`).

## Rust

### `limn-ratatui`

Streams `limn::each_token` into `ratatui_core` (re-exported by `ratatui`) `Text`, `Line`, and `Span` values with zero C or Oniguruma dependencies. Tabs expand to `tab_width` spaces by default (`4`); spans without `'\t'` (or with `tab_width: 0`) borrow directly from `src`.

```rust
use limn_ratatui::limn::{lang, theme};
use limn_ratatui::{Options, Renderer};

let renderer = Renderer::new(Options {
    theme: Some(&theme::TOKYO_NIGHT),
    background: true,
    ..Default::default()
});

let src = "fn main() {\n    println!(\"hello\");\n}\n";
let text = renderer.highlight(lang::all(), src, "rs");
```

Also provides `Renderer::highlight_owned` (for `Text<'static>`), `Renderer::render` (from precomputed `&[Token]`), and `token_style`. Disable default features (`default-features = false`) to pick a subset of languages from `limn-hl`.

### `limn-pulldown-cmark`

Lazy `pulldown-cmark` event iterator adapter that replaces fenced code blocks with highlighted `Event::Html` while passing all other events (including indented code blocks) through unchanged.

```rust
use limn_pulldown_cmark::Highlighter;
use limn_pulldown_cmark::limn::{lang, render::HtmlOptions, theme};

let hl = Highlighter::new(
    lang::all(),
    HtmlOptions {
        theme: Some(&theme::TOKYO_NIGHT),
        line_numbers: true,
        ..Default::default()
    },
)
.with_auto_detect(true);

let html = hl.render_html("```rs\nfn main() {}\n```\n");
```

For custom `pulldown_cmark::Parser` flags or event pipelines, wrap your iterator directly with `hl.events(parser)`.
