# Languages and Themes

## Supported Languages

| Group | Cargo Feature | Languages |
| --- | --- | --- |
| Systems and Hardware | `lang-systems` | ada, asm, c, cpp, fortran, glsl, go, pascal, rs, verilog, vhdl, wgsl, zig |
| Application and Managed | `lang-app` | cs, dart, groovy, java, kt, php, scala, solidity, swift, vb |
| Functional and Logic | `lang-functional` | clojure, elixir, elm, erlang, fsharp, gleam, haskell, lean, lisp, ocaml, prolog, scheme |
| Scripting and Scientific | `lang-scripting` | julia, lua, matlab, nix, perl, py, r, rb, tcl |
| JavaScript and TypeScript | `lang-js` | js, jsx, ts, tsx |
| Web Markup and Styles | `lang-web` | astro, css, html, scss, svelte, vue, xml |
| Docs and Diagrams | `lang-docs` | md, mermaid, rst, tex, typst |
| Data, Config, and Query | `lang-data` | antlr, cmake, graphql, hcl, ini, json, nginx, prisma, proto, sparql, sql, thrift, toml, yaml |
| Shell, Build, and Formats | `lang-shell` | awk, bash, bat, diff, docker, http, log, make, plain, powershell, regex |

### Canonical Names and Aliases

| Language | Aliases | Group |
| --- | --- | --- |
| `ada` | `adb`, `ads` | Systems and Hardware |
| `antlr` | `g4` | Data, Config, and Query |
| `asm` | `s`, `nasm`, `assembly` | Systems and Hardware |
| `astro` | - | Web Markup and Styles |
| `awk` | `gawk` | Shell, Build, and Formats |
| `bash` | `sh`, `shell`, `zsh`, `fish`, `console` | Shell, Build, and Formats |
| `bat` | `cmd`, `batch` | Shell, Build, and Formats |
| `c` | `h` | Systems and Hardware |
| `clojure` | `clj`, `cljs`, `cljc`, `edn` | Functional and Logic |
| `cmake` | - | Data, Config, and Query |
| `cpp` | `c++`, `cc`, `cxx`, `hpp` | Systems and Hardware |
| `cs` | `csharp`, `c#` | Application and Managed |
| `css` | - | Web Markup and Styles |
| `dart` | - | Application and Managed |
| `diff` | `patch` | Shell, Build, and Formats |
| `docker` | `dockerfile` | Shell, Build, and Formats |
| `elixir` | `ex`, `exs` | Functional and Logic |
| `elm` | - | Functional and Logic |
| `erlang` | `erl`, `hrl` | Functional and Logic |
| `fortran` | `f90`, `f95`, `f03`, `f77` | Systems and Hardware |
| `fsharp` | `fs`, `fsx`, `fsi` | Functional and Logic |
| `gleam` | - | Functional and Logic |
| `glsl` | `vert`, `frag` | Systems and Hardware |
| `go` | `golang` | Systems and Hardware |
| `graphql` | `gql` | Data, Config, and Query |
| `groovy` | `gradle` | Application and Managed |
| `haskell` | `hs` | Functional and Logic |
| `hcl` | `terraform`, `tf` | Data, Config, and Query |
| `html` | `htm` | Web Markup and Styles |
| `http` | - | Shell, Build, and Formats |
| `ini` | `conf`, `cfg`, `properties`, `dotenv`, `env` | Data, Config, and Query |
| `java` | - | Application and Managed |
| `js` | `javascript`, `mjs`, `cjs` | JavaScript and TypeScript |
| `json` | `jsonc`, `json5`, `jsonl`, `ndjson` | Data, Config, and Query |
| `jsx` | - | JavaScript and TypeScript |
| `julia` | `jl` | Scripting and Scientific |
| `kt` | `kotlin`, `kts` | Application and Managed |
| `lean` | `lean4` | Functional and Logic |
| `lisp` | `common-lisp`, `cl`, `el`, `elisp` | Functional and Logic |
| `log` | `logs` | Shell, Build, and Formats |
| `lua` | - | Scripting and Scientific |
| `make` | `makefile`, `mk` | Shell, Build, and Formats |
| `matlab` | `octave` | Scripting and Scientific |
| `md` | `markdown` | Docs and Diagrams |
| `mermaid` | `mmd` | Docs and Diagrams |
| `nginx` | `nginxconf` | Data, Config, and Query |
| `nix` | - | Scripting and Scientific |
| `ocaml` | `ml`, `mli` | Functional and Logic |
| `pascal` | `pas`, `delphi`, `dpr` | Systems and Hardware |
| `perl` | `pl`, `pm` | Scripting and Scientific |
| `php` | - | Application and Managed |
| `plain` | `text`, `txt` | Shell, Build, and Formats |
| `powershell` | `ps1`, `pwsh` | Shell, Build, and Formats |
| `prisma` | - | Data, Config, and Query |
| `prolog` | `plg`, `pro` | Functional and Logic |
| `proto` | `protobuf` | Data, Config, and Query |
| `py` | `python`, `python3` | Scripting and Scientific |
| `r` | - | Scripting and Scientific |
| `rb` | `ruby` | Scripting and Scientific |
| `regex` | `regexp` | Shell, Build, and Formats |
| `rs` | `rust` | Systems and Hardware |
| `rst` | `restructuredtext` | Docs and Diagrams |
| `scala` | `sc` | Application and Managed |
| `scheme` | `scm`, `racket`, `rkt` | Functional and Logic |
| `scss` | `sass`, `less` | Web Markup and Styles |
| `solidity` | `sol` | Application and Managed |
| `sparql` | `rq` | Data, Config, and Query |
| `sql` | `postgres`, `postgresql`, `sqlite`, `mysql` | Data, Config, and Query |
| `svelte` | - | Web Markup and Styles |
| `swift` | - | Application and Managed |
| `tcl` | - | Scripting and Scientific |
| `tex` | `latex` | Docs and Diagrams |
| `thrift` | - | Data, Config, and Query |
| `toml` | - | Data, Config, and Query |
| `ts` | `typescript`, `mts`, `cts` | JavaScript and TypeScript |
| `tsx` | - | JavaScript and TypeScript |
| `typst` | `typ` | Docs and Diagrams |
| `vb` | `vbnet`, `vba`, `vbs` | Application and Managed |
| `verilog` | `sv`, `systemverilog` | Systems and Hardware |
| `vhdl` | `vhd` | Systems and Hardware |
| `vue` | - | Web Markup and Styles |
| `wgsl` | - | Systems and Hardware |
| `xml` | `svg`, `plist` | Web Markup and Styles |
| `yaml` | `yml` | Data, Config, and Query |
| `zig` | - | Systems and Hardware |

## Built-in Themes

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

Kebab-case theme names map to each target's naming convention:

- **Go**: `theme.TokyoNight` (`theme.Default`)
- **Rust**: `theme::TOKYO_NIGHT` (`theme::DEFAULT`)
- **JS / TS**: `tokyoNight` (`defaultTheme`)
- **Zig**: `theme.tokyo_night` (`theme.default_theme`)
- **C**: kebab-case strings directly (`"tokyo-night"`)
