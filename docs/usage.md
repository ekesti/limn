# Usage and API Guide

Complete usage examples across all runtimes, HTML styling options, bundle/binary size tuning, and CLI flags. See [`languages.md`](languages.md) for all 85 languages and 26 themes, and [`integrations.md`](integrations.md) for Markdown and TUI framework adapters.

## Runtimes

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
	detected := limn.Detect(src) // or limn.DetectIn(src, reg) for subset registries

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
	_, _, _, _ = html, ansi, sheet, classed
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
    let detected = limn::detect(src); // or limn::detect_in(src, reg)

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

### JavaScript / TypeScript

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

### Zig

```sh
zig fetch --save git+https://github.com/ekesti/limn
```

```zig
const std = @import("std");
const limn = @import("limn");

pub fn highlight(alloc: std.mem.Allocator, src: []const u8) !void {
    const reg = limn.lang.all();
    const detected = limn.detect(src); // or limn.detectIn(src, reg)

    const html_r = limn.render.HtmlRenderer.init(.{ .theme = &limn.theme.tokyo_night });
    const html = try html_r.highlight(alloc, reg, src, detected);
    defer alloc.free(html);

    const ansi_r = limn.render.AnsiRenderer.init(.{ .theme = &limn.theme.tokyo_night });
    const ansi = try ansi_r.highlight(alloc, reg, src, detected);
    defer alloc.free(ansi);
}
```

### C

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

### CLI

Install with Go or download prebuilt binaries from [GitHub Releases](https://github.com/ekesti/limn/releases):

```sh
go install github.com/ekesti/limn/cmd/limn@latest
```

```sh
limn -theme tokyo-night path/to/file.go
limn -html -classes -lang ts < snippet.ts
limn -html -inline -line-numbers=false -lang sql < query.sql
limn -list-langs
limn -list-themes
```

Flags: `-lang`, `-theme` (default `tokyo-night`), `-html`, `-classes`, `-inline`, `-line-numbers` (default `true`), `-list-langs`, `-list-themes`.

## Cross-Target API Reference

| Operation | Go | Rust | JS / TS | Zig | C |
| --- | --- | --- | --- | --- | --- |
| Detect | `limn.Detect` | `limn::detect` | `detect` (`limn-hl/detect`) | `limn.detect` | `limn_detect` |
| Detect (scoped) | `limn.DetectIn` | `limn::detect_in` | `detectIn` (`limn-hl/detect`) | `limn.detectIn` | - |
| Tokenize | `EachToken` / `Tokenize` | `each_token` / `tokenize` | `eachToken` / `tokenize` | `eachToken` / `tokenize` | `limn_each_token` / `limn_tokenize` |
| Split lines | `SplitLines` | `split_lines` | `splitLines` | `splitLines` | - |
| HTML | `render.NewHTML` (`HTMLRenderer`) | `render::HtmlRenderer` | `HtmlRenderer` (`limn-hl/render`) | `render.HtmlRenderer` | `limn_render_html` |
| ANSI (24-bit) | `render.NewANSI` (`ANSIRenderer`) | `render::AnsiRenderer` | `AnsiRenderer` (`limn-hl/render`) | `render.AnsiRenderer` | `limn_render_ansi` |

`HtmlRenderer` and `AnsiRenderer` precompute per-token tags and escape sequences once and are safe to reuse across requests (including concurrent use in Go and Rust). Both expose `.highlight(...)` (tokenize + render) and `.render(...)` (render precomputed tokens).

## HTML Styling and Dark Mode

By default, `HtmlRenderer` emits `<pre class="limn ..."><code>...</code></pre>` with inline `style="..."` attributes so snippets work without external CSS.

- **Wrapper**: set `Wrapper` / `wrapper` to `pre` (default block), `code` (inline `<code>`), or `none` (bare `<span>` elements).
- **Line numbers**: enable `LineNumbers` / `lineNumbers` in `pre` wrapper mode to prepend `<span class="limn-numbers" aria-hidden="true">`.
- **CSS classes**: set `Classes` / `classes` to `true` (default prefix `limn`, customizable via `ClassPrefix` / `classPrefix`) and emit stylesheet rules with `CSS` / `css` or custom properties with `CSSVars` / `css_vars` / `cssVars`.

Example light/dark theme switching with `cssVars`:

```ts
import { cssVars, HtmlRenderer } from "limn-hl/render";
import { githubDark, githubLight } from "limn-hl/theme";

const stylesheet = `
:root { ${cssVars(githubLight)} }
@media (prefers-color-scheme: dark) { :root { ${cssVars(githubDark)} } }
.limn { background: var(--limn-bg); color: var(--limn-fg); overflow: auto; }
.limn-numbers { color: var(--limn-numbers); }
.limn-kwd { color: var(--limn-kwd); }
.limn-str { color: var(--limn-str); }
.limn-cmnt { color: var(--limn-cmnt); font-style: italic; }
`;
```

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

## Shrinking Bundle and Binary Size

- **JS / TS**: import only the languages and themes you need instead of `all()`, and skip `limn-hl/detect` if you always know the language. A single-language (`ts`) + HTML + theme bundle is `17.4 KB` gzipped vs `115.7 KB` gzipped for all 85 languages + 26 themes + detector (see [`benchmarks.md`](benchmarks.md)).
- **Rust**: disable default features and enable only the `lang-*` groups from [`languages.md`](languages.md) plus `render`, `themes`, or `detect`:

```toml
[dependencies]
limn-hl = { version = "0.5", default-features = false, features = ["lang-js", "render"] }
```

- **Go**: construct a subset registry with `limn.NewRegistry(lang.Go(), lang.TS())` instead of calling `lang.All()`, so unused language tables are dead-code eliminated by the linker.
