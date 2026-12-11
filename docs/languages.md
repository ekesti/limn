# Languages and Themes

## Supported Languages

| Group | Cargo Feature | Languages |
| --- | --- | --- |
| Systems and Hardware | `lang-systems` | ada, asl, asm, c, cpp, dts, fortran, glsl, go, hlsl, jai, llvm, nim, objc, objcpp, odin, pascal, rs, verilog, vhdl, wat, wgsl, zig |
| Application and Managed | `lang-app` | cangjie, cs, dart, groovy, java, kt, php, scala, solidity, swift, vala, vb |
| Functional and Logic | `lang-functional` | clojure, elixir, elm, erlang, fsharp, gleam, haskell, lean, lisp, moonbit, ocaml, prolog, scheme |
| Scripting and Scientific | `lang-scripting` | gdscript, julia, lua, matlab, nix, perl, py, r, rb, tcl, vim |
| JavaScript and TypeScript | `lang-js` | arkts, js, jsx, ts, tsx |
| Web Markup and Styles | `lang-web` | angular, astro, css, handlebars, html, jinja, liquid, nunjucks, sass, scss, svelte, svg, vue, wxml, xml |
| Docs and Diagrams | `lang-docs` | asciidoc, md, mdx, mermaid, rst, tex, typst |
| Data, Config, and Query | `lang-data` | antlr, apache, caddy, cmake, codeowners, cue, dotenv, gitattributes, gitignore, graphql, hcl, ini, jq, json, kdl, nginx, prisma, proto, sparql, sql, thrift, toml, yaml |
| Shell, Build, and Formats | `lang-shell` | awk, bash, bat, diff, docker, fish, http, just, log, make, meson, nu, plain, powershell, regex |

### Canonical Names and Aliases

| Language | Aliases | Group |
| --- | --- | --- |
| `ada` | `adb`, `ads` | Systems and Hardware |
| `angular` | `angular-html`, `ng-html`, `ng` | Web Markup and Styles |
| `antlr` | `g4` | Data, Config, and Query |
| `apache` | `htaccess`, `apacheconf`, `httpd` | Data, Config, and Query |
| `arkts` | `ets` | JavaScript and TypeScript |
| `asciidoc` | `adoc`, `asciidoctor` | Docs and Diagrams |
| `asl` | `acpi`, `dsl` | Systems and Hardware |
| `asm` | `s`, `nasm`, `assembly` | Systems and Hardware |
| `astro` | - | Web Markup and Styles |
| `awk` | `gawk` | Shell, Build, and Formats |
| `bash` | `sh`, `shell`, `zsh`, `console` | Shell, Build, and Formats |
| `bat` | `cmd`, `batch`, `dos` | Shell, Build, and Formats |
| `c` | `h` | Systems and Hardware |
| `caddy` | `caddyfile` | Data, Config, and Query |
| `cangjie` | `cj` | Application and Managed |
| `clojure` | `clj`, `cljs`, `cljc`, `edn` | Functional and Logic |
| `cmake` | - | Data, Config, and Query |
| `codeowners` | - | Data, Config, and Query |
| `cpp` | `c++`, `cc`, `cxx`, `hpp`, `cu`, `cuh`, `ino`, `hh`, `hxx` | Systems and Hardware |
| `cs` | `csharp`, `c#` | Application and Managed |
| `css` | `wxss` | Web Markup and Styles |
| `cue` | - | Data, Config, and Query |
| `dart` | - | Application and Managed |
| `diff` | `patch` | Shell, Build, and Formats |
| `docker` | `dockerfile` | Shell, Build, and Formats |
| `dotenv` | `env` | Data, Config, and Query |
| `dts` | `devicetree`, `dtsi`, `dtso` | Systems and Hardware |
| `elixir` | `ex`, `exs` | Functional and Logic |
| `elm` | - | Functional and Logic |
| `erlang` | `erl`, `hrl` | Functional and Logic |
| `fish` | - | Shell, Build, and Formats |
| `fortran` | `f90`, `f95`, `f03`, `f77` | Systems and Hardware |
| `fsharp` | `fs`, `fsx`, `fsi` | Functional and Logic |
| `gdscript` | `gd` | Scripting and Scientific |
| `gitattributes` | `git-attributes` | Data, Config, and Query |
| `gitignore` | `ignore`, `dockerignore`, `npmignore`, `prettierignore`, `eslintignore`, `stylelintignore`, `containerignore`, `hgignore` | Data, Config, and Query |
| `gleam` | - | Functional and Logic |
| `glsl` | `vert`, `frag` | Systems and Hardware |
| `go` | `golang` | Systems and Hardware |
| `graphql` | `gql` | Data, Config, and Query |
| `groovy` | `gradle`, `jenkinsfile` | Application and Managed |
| `handlebars` | `hbs`, `mustache` | Web Markup and Styles |
| `haskell` | `hs` | Functional and Logic |
| `hcl` | `terraform`, `tf`, `tfvars`, `tofu` | Data, Config, and Query |
| `hlsl` | `fx`, `hlsli` | Systems and Hardware |
| `html` | `htm`, `xhtml` | Web Markup and Styles |
| `http` | - | Shell, Build, and Formats |
| `ini` | `conf`, `cfg`, `properties`, `editorconfig`, `gitconfig`, `gitmodules`, `dosini`, `systemd` | Data, Config, and Query |
| `jai` | - | Systems and Hardware |
| `java` | - | Application and Managed |
| `jinja` | `jinja2`, `j2` | Web Markup and Styles |
| `jq` | - | Data, Config, and Query |
| `js` | `javascript`, `mjs`, `cjs` | JavaScript and TypeScript |
| `json` | `jsonc`, `json5`, `jsonl`, `ndjson` | Data, Config, and Query |
| `jsx` | - | JavaScript and TypeScript |
| `julia` | `jl` | Scripting and Scientific |
| `just` | `justfile` | Shell, Build, and Formats |
| `kdl` | - | Data, Config, and Query |
| `kt` | `kotlin`, `kts` | Application and Managed |
| `lean` | `lean4` | Functional and Logic |
| `liquid` | - | Web Markup and Styles |
| `lisp` | `common-lisp`, `cl`, `el`, `elisp` | Functional and Logic |
| `llvm` | `ll`, `llvm-ir` | Systems and Hardware |
| `log` | `logs` | Shell, Build, and Formats |
| `lua` | - | Scripting and Scientific |
| `make` | `makefile`, `mk` | Shell, Build, and Formats |
| `matlab` | `octave` | Scripting and Scientific |
| `md` | `markdown` | Docs and Diagrams |
| `mdx` | - | Docs and Diagrams |
| `mermaid` | `mmd` | Docs and Diagrams |
| `meson` | - | Shell, Build, and Formats |
| `moonbit` | `mbt` | Functional and Logic |
| `nginx` | `nginxconf` | Data, Config, and Query |
| `nim` | - | Systems and Hardware |
| `nix` | - | Scripting and Scientific |
| `nu` | `nushell` | Shell, Build, and Formats |
| `nunjucks` | `njk` | Web Markup and Styles |
| `objc` | `objective-c`, `obj-c` | Systems and Hardware |
| `objcpp` | `objective-c++`, `obj-c++`, `mm` | Systems and Hardware |
| `ocaml` | `ml`, `mli` | Functional and Logic |
| `odin` | - | Systems and Hardware |
| `pascal` | `pas`, `delphi`, `dpr` | Systems and Hardware |
| `perl` | `pl`, `pm` | Scripting and Scientific |
| `php` | - | Application and Managed |
| `plain` | `text`, `txt`, `plaintext` | Shell, Build, and Formats |
| `powershell` | `ps1`, `pwsh` | Shell, Build, and Formats |
| `prisma` | - | Data, Config, and Query |
| `prolog` | `plg`, `pro` | Functional and Logic |
| `proto` | `protobuf` | Data, Config, and Query |
| `py` | `python`, `python3`, `py3`, `starlark`, `bzl`, `bazel` | Scripting and Scientific |
| `r` | - | Scripting and Scientific |
| `rb` | `ruby` | Scripting and Scientific |
| `regex` | `regexp` | Shell, Build, and Formats |
| `rs` | `rust` | Systems and Hardware |
| `rst` | `restructuredtext` | Docs and Diagrams |
| `sass` | - | Web Markup and Styles |
| `scala` | `sc` | Application and Managed |
| `scheme` | `scm`, `racket`, `rkt` | Functional and Logic |
| `scss` | `less` | Web Markup and Styles |
| `solidity` | `sol` | Application and Managed |
| `sparql` | `rq` | Data, Config, and Query |
| `sql` | `postgres`, `postgresql`, `pgsql`, `psql`, `plsql`, `tsql`, `sqlite`, `mysql` | Data, Config, and Query |
| `svelte` | - | Web Markup and Styles |
| `svg` | - | Web Markup and Styles |
| `swift` | - | Application and Managed |
| `tcl` | - | Scripting and Scientific |
| `tex` | `latex` | Docs and Diagrams |
| `thrift` | - | Data, Config, and Query |
| `toml` | - | Data, Config, and Query |
| `ts` | `typescript`, `mts`, `cts` | JavaScript and TypeScript |
| `tsx` | - | JavaScript and TypeScript |
| `typst` | `typ` | Docs and Diagrams |
| `vala` | `vapi` | Application and Managed |
| `vb` | `vbnet`, `vba`, `vbs` | Application and Managed |
| `verilog` | `sv`, `systemverilog` | Systems and Hardware |
| `vhdl` | `vhd` | Systems and Hardware |
| `vim` | `viml`, `vimscript`, `vimrc` | Scripting and Scientific |
| `vue` | - | Web Markup and Styles |
| `wat` | `wast` | Systems and Hardware |
| `wgsl` | - | Systems and Hardware |
| `wxml` | - | Web Markup and Styles |
| `xml` | `plist`, `xaml`, `csproj`, `xsl`, `xslt` | Web Markup and Styles |
| `yaml` | `yml` | Data, Config, and Query |
| `zig` | - | Systems and Hardware |

## Built-in Themes

| Family | Light | Dark |
| --- | --- | --- |
| Atom One | one-light | atom-dark |
| Catppuccin | catppuccin-latte | catppuccin-mocha |
| Everforest | everforest-light | everforest-dark |
| Geist | geist-light | geist-dark |
| GitHub | github-light | github-dark, github-dim |
| Gruvbox | gruvbox-light | gruvbox-dark |
| Solarized | solarized-light | solarized-dark |
| VS Code Modern | vscode-light-modern | vscode-dark-modern |
| Dark-only | - | dark, dracula, monokai, night-owl, nord, tokyo-night, [undefined-theme](https://github.com/so1ve/nix-config/blob/main/dotfiles/nvim/colors/undefined.lua), vesper |

Kebab-case theme names map to each target's naming convention:

- **Go**: `theme.TokyoNight`
- **Rust**: `theme::TOKYO_NIGHT`
- **JS / TS**: `tokyoNight`
- **Zig**: `theme.tokyo_night`
- **C**: kebab-case strings directly (`"tokyo-night"`)
