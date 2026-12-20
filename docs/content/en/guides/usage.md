+++
title = "Usage"
description = "Complete limn usage examples across Go, Rust, JS/TS, Zig, C, and CLI, plus incremental scanning, themes, custom grammars, and size tuning."
+++

# Usage and API Guide

Complete usage examples across all runtimes, HTML styling options, custom grammars and themes, bundle/binary size tuning, and CLI flags. See [Languages and Themes](/reference/languages) for all supported languages and 25 themes, and [Framework Integrations](/guides/integrations) for Markdown and TUI framework adapters.

## Runtimes

### Go

```sh
go get ekesti.dev/limn
```

```go
package main

import (
	"fmt"

	"ekesti.dev/limn"
	"ekesti.dev/limn/lang"
	"ekesti.dev/limn/render"
	"ekesti.dev/limn/theme"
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
go install ekesti.dev/limn/cmd/limn@latest
```

```sh
limn -theme tokyo-night path/to/file.go
limn -html -classes -lang ts < snippet.ts
limn -html -inline -line-numbers=false -lang sql < query.sql
limn -list-langs
limn -list-themes
```

Flags: `-lang`, `-theme` (built-in name or JSON file path; default `tokyo-night`), `-html`, `-classes`, `-inline`, `-line-numbers` (default `true`), `-list-langs`, `-list-themes`.

## Cross-Target API Reference

| Operation | Go | Rust | JS / TS | Zig | C |
| --- | --- | --- | --- | --- | --- |
| Detect | `limn.Detect` | `limn::detect` | `detect` (`limn-hl/detect`) | `limn.detect` | `limn_detect` |
| Detect (scoped) | `limn.DetectIn` | `limn::detect_in` | `detectIn` (`limn-hl/detect`) | `limn.detectIn` | - |
| Tokenize | `EachToken` / `Tokenize` | `each_token` / `tokenize` | `eachToken` / `tokenize` | `eachToken` / `tokenize` | `limn_each_token` / `limn_tokenize` |
| Incremental scan | `ScanFrom` / `Checkpoint` | `scan_from` / `Checkpoint` | `scanFrom` / `Checkpoint` | `scanFrom` / `Checkpoint` | - |
| Split lines | `SplitLines` | `split_lines` | `splitLines` | `splitLines` | - |
| HTML | `render.NewHTML` (`HTMLRenderer`) | `render::HtmlRenderer` | `HtmlRenderer` (`limn-hl/render`) | `render.HtmlRenderer` | `limn_render_html` |
| ANSI (24-bit) | `render.NewANSI` (`ANSIRenderer`) | `render::AnsiRenderer` | `AnsiRenderer` (`limn-hl/render`) | `render.AnsiRenderer` | `limn_render_ansi` |

`HtmlRenderer` and `AnsiRenderer` precompute per-token tags and escape sequences once and are safe to reuse across requests (including concurrent use in Go and Rust). Both expose `.highlight(...)` (tokenize + render) and `.render(...)` (render precomputed tokens).

## Incremental Scanning

Editors and live previews can re-highlight after edits without rescanning from offset `0` using `Checkpoint` and `scan_from` / `ScanFrom` / `scanFrom`:

- **Input**: pass `(tail, base_offset, checkpoint)` where `tail` is the document slice starting at `base_offset` (works with contiguous strings `&src[offset..]` as well as rope-backed slices).
- **Absolute offsets**: emitted `Token` spans and checkpoint offsets are always absolute document byte offsets (`>= base_offset`).
- **Line-boundary convergence**: `on_checkpoint(offset, cp)` is invoked at each safe line start after `'\n'`, with all tokens before `offset` already delivered. Return `false` once `cp` matches the previously cached checkpoint for that line to stop scanning immediately.
- **Embedded languages**: checkpoints preserve both the VM mode stack and active nested embedded-language frames (HTML/Vue/Svelte/Astro `<script>` and `<style>`, Markdown/Typst fenced code blocks, and Bash/PHP/Ruby/HCL/Dockerfile heredocs), so edits inside large embedded blocks also resume in place.

**Rust:**

```rust
use limn::{Checkpoint, Token, lang};

let reg = lang::all();
let init = Checkpoint::initial();

// Initial pass: cache one checkpoint per line start (offset 0 uses Checkpoint::initial()).
let mut line_offs = vec![0usize];
let mut line_cps = vec![Checkpoint::initial()];
let mut tokens: Vec<Token> = Vec::new();
reg.scan_from(
    src,
    0,
    &init,
    "rs",
    |tok| tokens.push(tok),
    |off, cp| {
        line_offs.push(off);
        line_cps.push(cp.clone());
        true
    },
);

// After a single-line edit at `edited_line` (changing length by `delta` bytes),
// resume from its cached checkpoint and stop once a subsequent line's state converges.
let start_off = line_offs[edited_line];
let delta = edited_src.len() as isize - src.len() as isize;
let mut line = edited_line;
let mut updated: Vec<Token> = Vec::new();
reg.scan_from(
    &edited_src[start_off..],
    start_off,
    &line_cps[edited_line],
    "rs",
    |tok| updated.push(tok),
    |off, cp| {
        line += 1;
        let expected_off = line_offs.get(line).map(|&o| o.wrapping_add_signed(delta));
        !(expected_off == Some(off) && cp == &line_cps[line])
    },
);
```

**Go:**

```go
reg := lang.All()
var lineOffs = []int{0}
var lineCPs = []limn.Checkpoint{{}} // zero value is the initial checkpoint

reg.ScanFrom(src, 0, limn.Checkpoint{}, "go",
	func(tok limn.Token) { /* store token */ },
	func(off int, cp limn.Checkpoint) bool {
		lineOffs = append(lineOffs, off)
		lineCPs = append(lineCPs, cp)
		return true
	},
)

// Resume after a single-line edit at editedLine; Checkpoints compare directly with ==.
startOff := lineOffs[editedLine]
delta := len(editedSrc) - len(src)
line := editedLine
reg.ScanFrom(editedSrc[startOff:], startOff, lineCPs[editedLine], "go",
	func(tok limn.Token) { /* update line tokens */ },
	func(off int, cp limn.Checkpoint) bool {
		line++
		return !(line < len(lineCPs) && lineOffs[line]+delta == off && cp == lineCPs[line])
	},
)
```

**JavaScript / TypeScript:**

```ts
import { Checkpoint } from "limn-hl";
import { all } from "limn-hl/lang";

const reg = all();
const lineOffs = [0];
const lineCPs = [Checkpoint.INITIAL];

reg.scanFrom(src, 0, Checkpoint.INITIAL, "ts", () => {}, (off, cp) => {
  lineOffs.push(off);
  lineCPs.push(cp);
  return true;
});

const startOff = lineOffs[editedLine]!;
const delta = editedSrc.length - src.length;
let line = editedLine;
reg.scanFrom(
  editedSrc.slice(startOff),
  startOff,
  lineCPs[editedLine]!,
  "ts",
  (tok) => { /* update line tokens */ },
  (off, cp) => {
    line++;
    return !(line < lineCPs.length && lineOffs[line]! + delta === off && cp.equals(lineCPs[line]!));
  },
);
```

**Zig:**

```zig
const reg = limn.lang.all();

// Checkpoint is a zero-allocator value type (.initial, .isInitial(), .eql()).
// Pass `null` for on_checkpoint when resuming without collecting new checkpoints.
reg.scanFrom(
    edited_src[start_off..],
    start_off,
    saved_cp,
    "zig",
    &ctx,
    onToken,
    onCheckpoint,
);
```

## HTML Styling and Dark Mode

By default, `HtmlRenderer` emits `<pre class="limn ..."><code>...</code></pre>` with inline `style="..."` attributes so snippets work without external CSS.

- **Wrapper**: set `Wrapper` / `wrapper` to `pre` (default block), `code` (inline `<code>`), or `none` (bare `<span>` elements).
- **Line numbers**: enable `LineNumbers` / `lineNumbers` in `pre` wrapper mode to prepend `<span class="limn-numbers" aria-hidden="true">`.
- **Font styles**: per-token `bold`, `italic`, and `underline` flags live on `Theme` (`Styles` / `styles`) and are honored uniformly by HTML, ANSI, CSS, Ratatui, and C renderers (built-in themes mark comments italic by default).
- **CSS classes**: set `Classes` / `classes` to `true` (default prefix `limn`, customizable via `ClassPrefix` / `classPrefix`) and emit stylesheet rules with `CSS` / `css`, or custom properties with `CSSVars` / `css_vars` / `cssVars` paired with `CSSVarRules` / `css_var_rules` / `cssVarRules`.

Example light/dark theme switching with `cssVars` + `cssVarRules`:

```ts
import { cssVarRules, cssVars } from "limn-hl/render";
import { githubDark, githubLight } from "limn-hl/theme";

const stylesheet = `
:root { color-scheme: light; ${cssVars(githubLight)} }
@media (prefers-color-scheme: dark) { :root { color-scheme: dark; ${cssVars(githubDark)} } }
${cssVarRules()}
`;
```

## Custom Themes

Every runtime lets you build a theme from scratch or override individual token colors and font styles (`bold`, `italic`, `underline`) on top of a built-in theme:

- **JS / TS**: `defineTheme(...)` and `extendTheme(base, overrides)` accept semantic token keys (`kwd`, `str`, `cmnt`, etc.) mapped to a color string or `{ color, bold, italic, underline }`:

```ts
import { extendTheme, tokyoNight } from "limn-hl/theme";

const custom = extendTheme(tokyoNight, {
  name: "my-tokyo",
  tokens: {
    kwd: { color: "#ff00aa", bold: true },
    cmnt: { color: "#777777", italic: false },
  },
});
```

- **Go**: `theme.Theme` is a plain value struct with `With`, `WithTokens`, and `WithStyle` helpers:

```go
custom := theme.TokyoNight.
	With(limn.Keyword, "#ff00aa").
	WithStyle(limn.Keyword, theme.StyleBold).
	WithStyle(limn.Comment, 0)
```

- **Rust**: `Color::new` accepts `'static` literals at compile time and `Color::owned` accepts runtime `String` values (e.g. from JSON/TOML); `FontStyle` supports `BOLD | ITALIC | UNDERLINE`:

```rust
let custom = theme::TOKYO_NIGHT
    .clone()
    .with_name("my-tokyo")
    .with_token(TokenKind::Keyword, theme::Color::owned(user_hex))
    .with_style(TokenKind::Keyword, theme::FontStyle::BOLD)
    .with_style(TokenKind::Comment, theme::FontStyle::NONE);
```

- **Zig**: `const custom = limn.theme.tokyo_night.withToken(.keyword, "#ff00aa").withStyle(.keyword, .{ .bold = true }).withStyle(.comment, .{});`
- **C**: pass a `limn_custom_theme` (with `tokens` and `styles` bitmasks `LIMN_STYLE_BOLD | LIMN_STYLE_ITALIC | LIMN_STYLE_UNDERLINE`) via `limn_html_options.custom_theme` or `limn_render_ansi_custom`.
- **CLI**: pass a JSON file to `-theme` (with optional `"extends"` to inherit from any built-in theme):

```json
{
  "name": "my-tokyo",
  "extends": "tokyo-night",
  "bg": "#101018",
  "tokens": {
    "kwd": { "color": "#ff00aa", "bold": true },
    "cmnt": { "color": "#777777", "italic": false }
  }
}
```

Token CSS class suffixes (`--limn-*` / `.limn-*`):

| Category | CSS Suffixes |
| --- | --- |
| Syntax | `kwd`, `type`, `oper`, `punct`, `section` |
| Literals | `const`, `num`, `str`, `esc`, `cmnt` |
| Identifiers | `func`, `var`, `prop` |
| Diff and Status | `ins`, `del`, `err` |

## Custom Grammars

You can register custom or proprietary languages at runtime in Go, Rust, JS/TS, and Zig by supplying a scanner function and attaching the resulting `Grammar` to a `Registry` (via `with` / `With` to extend built-in languages, or `Registry::new` / `NewRegistry` / `new Registry` / `Registry.init` for a standalone registry). In Rust, custom grammars and incremental `scan_from` checkpoints work even with `default-features = false`.

Inside a scanner `(src, e)`, `Emitter` handles the engine plumbing:

- **`emit(start, end, kind)`**: emits a span relative to `src`. Unemitted gaps are filled automatically with `TokenKind::Plain` (or `fallback` inside an `embed`), overlaps are clipped, and adjacent tokens of the same kind are coalesced.
- **`lookup(name)` + `embed(src, start, end, grammar, fallback)`**: delegates a sub-range to any built-in or custom grammar in the active `Registry`.
- **`stopped()`**: reports whether the caller stopped early (from `each_token_while` or `scan_from`).
- **`wants_checkpoints()`, `resume_state()`, `checkpoint(offset, state)`**: lets a custom scanner participate in `scan_from` incremental line-by-line highlighting without coupling to `limn`'s internal VM bytecode.

### Example (Rust: multi-line state, embedded JS, and `scan_from` checkpoints)

```rust
use limn::{Checkpoint, Grammar, TokenKind};

fn my_dsl_grammar() -> Grammar {
    Grammar::new("my-dsl", &["mydsl"], |src, e| {
        let mut in_comment = e.resume_state() == [1];
        let bytes = src.as_bytes();
        let mut i = 0;

        while i < bytes.len() && !e.stopped() {
            if in_comment {
                let start = i;
                while i < bytes.len() {
                    if bytes[i] == b'\n' {
                        i += 1;
                        e.emit(start, i, TokenKind::Comment);
                        if !e.checkpoint(i, &[1]) {
                            return;
                        }
                        break;
                    }
                    if bytes[i..].starts_with(b"*/") {
                        i += 2;
                        in_comment = false;
                        e.emit(start, i, TokenKind::Comment);
                        break;
                    }
                    i += 1;
                }
                if i == bytes.len() && in_comment {
                    e.emit(start, i, TokenKind::Comment);
                }
                continue;
            }

            if bytes[i] == b'\n' {
                i += 1;
                // Empty state normalizes to Checkpoint::initial().
                if !e.checkpoint(i, &[]) {
                    return;
                }
                continue;
            }

            if bytes[i..].starts_with(b"/*") {
                in_comment = true;
                e.emit(i, i + 2, TokenKind::Comment);
                i += 2;
                continue;
            }

            // Delegate `<js>...</js>` blocks to the built-in JS grammar.
            if bytes[i..].starts_with(b"<js>") {
                e.emit(i, i + 4, TokenKind::Keyword);
                let body_start = i + 4;
                let body_end = src[body_start..]
                    .find("</js>")
                    .map(|rel| body_start + rel)
                    .unwrap_or(src.len());
                e.embed(src, body_start, body_end, e.lookup("js"), TokenKind::Plain);
                i = body_end;
                if bytes[i..].starts_with(b"</js>") {
                    e.emit(i, i + 5, TokenKind::Keyword);
                    i += 5;
                }
                continue;
            }

            if bytes[i..].starts_with(b"rule")
                && !bytes.get(i + 4).is_some_and(u8::is_ascii_alphanumeric)
            {
                e.emit(i, i + 4, TokenKind::Keyword);
                i += 4;
                continue;
            }

            i += 1;
        }
    })
}

let reg = limn::lang::all().with([my_dsl_grammar()]);
let src = "/* multi-line\ncomment */\nrule demo <js>const n = 1;</js>\n";
let tokens = reg.tokenize(src, "mydsl");

// Incremental scanning works identically to built-in grammars.
let mut checkpoints = Vec::new();
reg.scan_from(
    src,
    0,
    &Checkpoint::initial(),
    "my-dsl",
    |_tok| {},
    |off, cp| {
        checkpoints.push((off, cp.clone()));
        true
    },
);
```

### API Reference by Runtime

| Operation | Rust | Go | JS / TS | Zig |
| --- | --- | --- | --- | --- |
| Construct grammar | `Grammar::new(name, aliases, scan)` | `limn.NewGrammar(name, scan, aliases...)` | `new Grammar(name, scan, ...aliases)` | `limn.Grammar.init(name, scan, aliases)` |
| Extend registry | `reg.with([g])` | `reg.With(g)` | `reg.with([g])` | `reg.with(alloc, &.{g})` |
| Emit token | `e.emit(start, end, kind)` | `e.Emit(start, end, kind)` | `e.emit(start, end, kind)` | `e.emit(start, end, kind)` |
| Embed language | `e.embed(src, s, end, e.lookup("js"), fb)` | `e.Embed(src, s, end, e.Lookup("js"), fb)` | `e.embed(src, s, end, e.lookup("js"), fb)` | `e.embed(src, s, end, e.lookup("js"), fb)` |
| Checkpoints active | `e.wants_checkpoints()` | `e.WantsCheckpoints()` | `e.wantsCheckpoints()` | `e.wantsCheckpoints()` |
| Read resume state | `e.resume_state() -> &[u8]` | `e.ResumeState() []byte` | `e.resumeState(): Uint8Array` | `e.resumeState() []const u8` |
| Report checkpoint | `e.checkpoint(off, state) -> bool` | `e.Checkpoint(off, state) bool` | `e.checkpoint(off, state): boolean` | `e.checkpoint(off, state) bool` |

### Guidelines for Custom Scanners

- **Report checkpoints at safe line starts**: call `checkpoint(offset, state)` immediately after consuming `'\n'` (with `offset` relative to the current `src` slice) and return immediately when it returns `false`. `Emitter` flushes all tokens before `offset` before invoking the caller's `on_checkpoint` callback.
- **Normalize the default state to empty bytes**: passing `&[]` / `nil` / `new Uint8Array(0)` / `&.{}` produces `Checkpoint::initial()`, so a scanner that returns to its default state converges cleanly with `==` / `equals` / `eql`.
- **Keep checkpoint state compact**: states of 6 bytes or fewer stay inline with zero heap allocation in Rust and Go. Zig's `Checkpoint` is a zero-allocator value type supporting up to `engine.max_cp_stack` (16) bytes; longer states are skipped.
- **Check `wants_checkpoints()` before serializing**: if your scanner builds a non-trivial byte buffer for checkpoint state, guard serialization with `wants_checkpoints()` so ordinary `tokenize` / `each_token` calls pay no overhead.
- **Public languages belong upstream**: if the language is public and broadly useful, consider adding it in `syntax/langs/` instead so all five runtimes and offline detection get it automatically (see [`CONTRIBUTING.md`](https://github.com/ekesti/limn/blob/main/CONTRIBUTING.md)).

## Shrinking Bundle and Binary Size

- **JS / TS**: import only the languages and themes you need instead of `all()`, and skip `limn-hl/detect` if you always know the language. A single-language (`ts`) + HTML + theme bundle is `21.5 KB` gzipped vs `236.3 KB` gzipped for all 183 languages + 25 themes + detector (see [Benchmarks](/benchmarks)).
- **Rust**: disable default features and enable only the `lang-*` groups from [Languages and Themes](/reference/languages) plus `render`, `themes`, or `detect`:

```toml
[dependencies]
limn-hl = { version = "0.5", default-features = false, features = ["lang-js", "render"] }
```

- **Go**: construct a subset registry with `limn.NewRegistry(lang.Go(), lang.TS())` instead of calling `lang.All()`, so unused language tables are dead-code eliminated by the linker.
