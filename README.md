# limn

Tiny, fast, zero-dependency, synchronous syntax highlighter.

- **Zero runtime dependencies:** self-contained native libraries with no external parser toolchains or regex engines
- **Built for throughput and low memory:** byte-dispatched state machines, 12-byte offset+kind `Token` values, open-addressed `WordTable` lookups, and zero-allocation token streaming into caller buffers or callbacks
- **Complete, contiguous output:** adjacent same-kind tokens coalesce automatically and unmatched spans fill monotonically across the input

## Design & Scope

`limn` targets fast lexical highlighting for editors, terminals, CLIs, and static rendering.

- **Guaranteed:** strict lexical boundaries (strings, escapes, raw and multiline quotes, nested comments, regex literals, string/template interpolations, markup tags and attributes), non-keyword member/key disambiguation, and single-token type-intro highlighting (`type`, `struct`, `class`, `interface`, `enum`, `trait`, `->`).
- **Out of scope:** `limn` is not a parser, AST builder, or semantic highlighter. Arbitrary generic angle-bracket expressions and full type-annotation grammars are intentionally excluded so state machines stay small and predictable. Use Tree-sitter or Shiki when full syntactic or semantic accuracy is needed.

## Implementations

### Go

Pure standard-library Go (`CGO_ENABLED=0`) split into `limn`, `limn/cursor`, `limn/lang`, `limn/theme`, and `limn/render`, with zero `init()` functions for dead-code elimination.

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

	// Stream tokens with zero heap allocations, or reuse a slice via TokenizeAppend.
	limn.EachToken(src, lang.Go(), nil, func(tok limn.Token) {
		fmt.Printf("[%d:%d] %-6s %q\n", tok.Start, tok.End, tok.Kind, tok.Text(src))
	})

	reg := lang.All()
	html := render.HTML(reg, src, render.HTMLOptions{
		Lang:  limn.Detect(src),
		Theme: &theme.TokyoNight,
	})
	css := render.CSS(&theme.GithubDark, "")
	ansi := render.ANSI(reg, src, "go", &theme.TokyoNight)
	_, _, _ = html, css, ansi
}
```

CLI:

```sh
go run ./cmd/limn -theme tokyo-night path/to/file.go
go run ./cmd/limn -html -lang ts < snippet.ts
```

### Rust

Zero-dependency crate `limn-hl` (imported as `limn`) with `#![forbid(unsafe_code)]` and modular Cargo feature gates (`lang-clike`, `lang-js`, `lang-scripting`, `lang-data`, `lang-markup`, `lang-shell`, `themes`, `render`, `detect`).

```toml
[dependencies]
limn-hl = "0.1" # use limn::{detect, lang, render, theme};
```

```rust
use limn::render::{self, HtmlOptions};
use limn::{Token, detect, each_token, lang, theme, tokenize_into};

fn main() {
    let src = "fn main() { println!(\"hi\"); }\n";

    each_token(src, Some(lang::rs()), None, |tok| {
        println!("[{}:{}] {:?}", tok.start, tok.end, tok.kind);
    });

    let mut buf: Vec<Token> = Vec::new();
    tokenize_into(&mut buf, src, Some(lang::rs()), None);

    let reg = lang::all();
    let html = render::html(
        reg,
        src,
        HtmlOptions {
            lang: detect(src),
            theme: Some(&theme::TOKYO_NIGHT),
            ..HtmlOptions::default()
        },
    );
    let css = render::css(&theme::GITHUB_DARK, "");
    let ansi = render::ansi(reg, src, "rs", &theme::TOKYO_NIGHT);
    let _ = (buf, html, css, ansi);
}
```

### JavaScript / TypeScript

Zero-dependency standalone ESM (`limn-hl`) with ES2022 standard JavaScript and `.d.ts` declarations, split cleanly by subpath (`limn-hl`, `limn-hl/cursor`, `limn-hl/detect`, `limn-hl/lang`, `limn-hl/render`, `limn-hl/theme`) for bundler tree-shaking. Token `start` / `end` offsets use native UTF-16 code units matching `String.prototype.slice`.

```sh
npm install limn-hl
```

```ts
import { eachToken, kindName } from "limn-hl";
import { detect } from "limn-hl/detect";
import { all, ts } from "limn-hl/lang";
import { ansi, css, html } from "limn-hl/render";
import { githubDark, tokyoNight } from "limn-hl/theme";

const src = "export function hello(name: string) { return `hi ${name}` }\n";

// Stream tokens directly into a callback, or reuse an array via tokenizeInto.
eachToken(src, ts(), undefined, (tok) => {
  console.log(
    `[${tok.start}:${tok.end}] ${kindName(tok.kind)} ${src.slice(tok.start, tok.end)}`,
  );
});

const reg = all();
const lang = detect(src);
const outHtml = html(reg, src, { lang, theme: githubDark });
const outCss = css(githubDark, "");
const outAnsi = ansi(reg, src, lang, tokyoNight);
```

## Supported Languages (59)

`asm` (`s`, `nasm`, `assembly`), `astro`, `bash` (`sh`, `shell`, `zsh`, `fish`, `console`), `bat` (`cmd`, `batch`), `c` (`h`), `cmake`, `cpp` (`c++`, `cc`, `cxx`, `hpp`), `cs` (`csharp`, `c#`), `css`, `dart`, `diff` (`patch`), `docker` (`dockerfile`), `gleam`, `glsl` (`vert`, `frag`), `go` (`golang`), `graphql` (`gql`), `groovy` (`gradle`), `hcl` (`terraform`, `tf`), `html` (`htm`), `http`, `ini` (`conf`, `cfg`, `properties`, `dotenv`, `env`), `java`, `js` (`javascript`, `mjs`, `cjs`), `json` (`jsonc`, `json5`, `jsonl`, `ndjson`), `jsx`, `kt` (`kotlin`, `kts`), `log` (`logs`), `lua`, `make` (`makefile`, `mk`), `md` (`markdown`), `mermaid` (`mmd`), `nginx` (`nginxconf`), `nix`, `php`, `plain` (`text`, `txt`), `powershell` (`ps1`, `pwsh`), `prisma`, `proto` (`protobuf`), `py` (`python`, `python3`), `r`, `rb` (`ruby`), `regex` (`regexp`), `rs` (`rust`), `scala` (`sc`), `scss` (`sass`, `less`), `solidity` (`sol`), `sql` (`postgres`, `postgresql`, `sqlite`, `mysql`), `svelte`, `swift`, `tex` (`latex`), `toml`, `ts` (`typescript`, `mts`, `cts`), `tsx`, `typst` (`typ`), `vue`, `wgsl`, `xml` (`svg`, `plist`), `yaml` (`yml`), `zig`.

## Built-in Themes (25)

`default`, `dark`, `atom-dark`, `catppuccin-latte`, `catppuccin-mocha`, `dracula`, `everforest-dark`, `everforest-light`, `geist-dark`, `geist-light`, `github-dark`, `github-dim`, `github-light`, `gruvbox-dark`, `gruvbox-light`, `monokai`, `night-owl`, `nord`, `one-light`, `solarized-dark`, `solarized-light`, `tokyo-night`, `vesper`, `vscode-dark-modern`, `vscode-light-modern`.

Target-language identifier names are derived mechanically from the kebab-case theme name (for example, `tokyo-night` becomes `TokyoNight` in Go, `TOKYO_NIGHT` in Rust, and `tokyoNight` in JavaScript / TypeScript; `default` becomes `defaultTheme` in JS/TS).

## Development

- `spec/` - theme (`themes.ts`) and declarative language (`langs.ts`) specs plus Bun generator (`gen.ts`)
- `fixtures/` - shared token, detection, and render golden suites
- `*.go`, `cursor/`, `lang/`, `theme/`, `render/` - Go implementation and CLI
- `rust/` - Rust implementation (`limn-hl`)
- `js/` - JavaScript / TypeScript implementation (`limn-hl`)

```sh
just gen    # regenerate theme and language files from spec/
just check  # verify generated files, formatting, linters, and test suites
just bench  # run throughput benchmarks across implementations
```

## License

[MIT](LICENSE)
