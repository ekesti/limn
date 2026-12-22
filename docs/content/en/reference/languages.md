+++
title = "Languages and Themes"
description = "All 184 built-in languages, canonical names, aliases, Cargo feature groups, and 25 built-in themes in limn."
+++

# Languages and Themes

## Supported Languages

| Group | Cargo Feature | Languages |
| --- | --- | --- |
| Systems and Hardware | `lang-systems` | ada, asl, asm, c, c3, cpp, d, dts, fortran, gdshader, glsl, go, hlsl, jai, llvm, nim, objc, objcpp, odin, openscad, pascal, rs, shaderlab, v, verilog, vhdl, wat, wgsl, zig |
| Application and Managed | `lang-app` | abap, apex, cairo, cangjie, cobol, crystal, cs, dart, groovy, hack, haxe, java, kt, move, php, qml, scala, solidity, swift, vala, vb, vyper |
| Functional and Logic | `lang-functional` | clojure, coq, elixir, elm, erlang, fsharp, gleam, haskell, lean, lisp, moonbit, ocaml, prolog, purescript, scheme |
| Scripting and Scientific | `lang-scripting` | ahk, applescript, gdscript, julia, lua, luau, matlab, mojo, nix, perl, py, r, raku, rb, tcl, vim, wolfram |
| JavaScript and TypeScript | `lang-js` | arkts, coffee, js, jsx, ts, tsx |
| Web Markup and Styles | `lang-web` | angular, astro, blade, css, erb, haml, handlebars, html, jinja, liquid, nunjucks, pug, razor, sass, scss, stylus, svelte, svg, templ, twig, vue, wxml, xml |
| Docs and Diagrams | `lang-docs` | asciidoc, bibtex, gherkin, lineform, md, mdx, mermaid, org, rst, tex, typst, wikitext |
| Data, Config, and Query | `lang-data` | antlr, apache, beancount, bicep, caddy, cmake, codeowners, codeql, csv, cue, cypher, dotenv, git-commit, git-rebase, gitattributes, gitignore, graphql, hcl, ini, jq, json, jsonnet, kdl, kusto, nginx, pkl, po, prisma, proto, puppet, ron, smithy, sparql, sql, ssh-config, surrealql, thrift, toml, tsv, turtle, typespec, wit, yaml |
| Shell, Build, and Formats | `lang-shell` | awk, bash, bat, diff, docker, fish, gn, http, hurl, just, log, make, meson, nu, plain, powershell, regex |

### Canonical Names and Aliases

| Language | Aliases | Group |
| --- | --- | --- |
| `abap` | - | Application and Managed |
| `ada` | `adb`, `ads` | Systems and Hardware |
| `ahk` | `autohotkey`, `ahk1`, `ahk2` | Scripting and Scientific |
| `angular` | `angular-html`, `ng-html`, `ng` | Web Markup and Styles |
| `antlr` | `g4` | Data, Config, and Query |
| `apache` | `htaccess`, `apacheconf`, `httpd` | Data, Config, and Query |
| `apex` | - | Application and Managed |
| `applescript` | - | Scripting and Scientific |
| `arkts` | `ets` | JavaScript and TypeScript |
| `asciidoc` | `adoc`, `asciidoctor` | Docs and Diagrams |
| `asl` | `acpi`, `dsl` | Systems and Hardware |
| `asm` | `s`, `nasm`, `assembly`, `mipsasm`, `mips`, `riscv` | Systems and Hardware |
| `astro` | - | Web Markup and Styles |
| `awk` | `gawk` | Shell, Build, and Formats |
| `bash` | `sh`, `shell`, `zsh`, `console` | Shell, Build, and Formats |
| `bat` | `cmd`, `batch`, `dos` | Shell, Build, and Formats |
| `beancount` | - | Data, Config, and Query |
| `bibtex` | `bib` | Docs and Diagrams |
| `bicep` | - | Data, Config, and Query |
| `blade` | `laravel-blade` | Web Markup and Styles |
| `c` | `h` | Systems and Hardware |
| `c3` | - | Systems and Hardware |
| `caddy` | `caddyfile` | Data, Config, and Query |
| `cairo` | - | Application and Managed |
| `cangjie` | `cj` | Application and Managed |
| `clojure` | `clj`, `cljs`, `cljc`, `edn` | Functional and Logic |
| `cmake` | - | Data, Config, and Query |
| `cobol` | `cob` | Application and Managed |
| `codeowners` | - | Data, Config, and Query |
| `codeql` | `ql` | Data, Config, and Query |
| `coffee` | `coffeescript` | JavaScript and TypeScript |
| `coq` | `rocq` | Functional and Logic |
| `cpp` | `c++`, `cc`, `cxx`, `hpp`, `cu`, `cuh`, `ino`, `hh`, `hxx` | Systems and Hardware |
| `crystal` | `cr` | Application and Managed |
| `cs` | `csharp`, `c#` | Application and Managed |
| `css` | `wxss`, `qss` | Web Markup and Styles |
| `csv` | - | Data, Config, and Query |
| `cue` | - | Data, Config, and Query |
| `cypher` | `cql` | Data, Config, and Query |
| `d` | `dlang` | Systems and Hardware |
| `dart` | - | Application and Managed |
| `diff` | `patch` | Shell, Build, and Formats |
| `docker` | `dockerfile` | Shell, Build, and Formats |
| `dotenv` | `env` | Data, Config, and Query |
| `dts` | `devicetree`, `dtsi`, `dtso` | Systems and Hardware |
| `elixir` | `ex`, `exs` | Functional and Logic |
| `elm` | - | Functional and Logic |
| `erb` | `rhtml` | Web Markup and Styles |
| `erlang` | `erl`, `hrl` | Functional and Logic |
| `fish` | - | Shell, Build, and Formats |
| `fortran` | `f90`, `f95`, `f03`, `f77` | Systems and Hardware |
| `fsharp` | `fs`, `fsx`, `fsi` | Functional and Logic |
| `gdscript` | `gd` | Scripting and Scientific |
| `gdshader` | - | Systems and Hardware |
| `gherkin` | `cucumber` | Docs and Diagrams |
| `git-commit` | `gitcommit` | Data, Config, and Query |
| `git-rebase` | `gitrebase` | Data, Config, and Query |
| `gitattributes` | `git-attributes` | Data, Config, and Query |
| `gitignore` | `ignore`, `dockerignore`, `npmignore`, `prettierignore`, `eslintignore`, `stylelintignore`, `containerignore`, `hgignore` | Data, Config, and Query |
| `gleam` | - | Functional and Logic |
| `glsl` | `vert`, `frag` | Systems and Hardware |
| `gn` | - | Shell, Build, and Formats |
| `go` | `golang` | Systems and Hardware |
| `graphql` | `gql` | Data, Config, and Query |
| `groovy` | `gradle`, `jenkinsfile` | Application and Managed |
| `hack` | - | Application and Managed |
| `haml` | - | Web Markup and Styles |
| `handlebars` | `hbs`, `mustache` | Web Markup and Styles |
| `haskell` | `hs` | Functional and Logic |
| `haxe` | `hx` | Application and Managed |
| `hcl` | `terraform`, `tf`, `tfvars`, `tofu` | Data, Config, and Query |
| `hlsl` | `fx`, `hlsli` | Systems and Hardware |
| `html` | `htm`, `xhtml` | Web Markup and Styles |
| `http` | - | Shell, Build, and Formats |
| `hurl` | - | Shell, Build, and Formats |
| `ini` | `conf`, `cfg`, `properties`, `editorconfig`, `gitconfig`, `gitmodules`, `dosini`, `systemd`, `desktop`, `reg` | Data, Config, and Query |
| `jai` | - | Systems and Hardware |
| `java` | - | Application and Managed |
| `jinja` | `jinja2`, `j2` | Web Markup and Styles |
| `jq` | - | Data, Config, and Query |
| `js` | `javascript`, `mjs`, `cjs` | JavaScript and TypeScript |
| `json` | `jsonc`, `json5`, `jsonl`, `ndjson` | Data, Config, and Query |
| `jsonnet` | `libsonnet` | Data, Config, and Query |
| `jsx` | - | JavaScript and TypeScript |
| `julia` | `jl` | Scripting and Scientific |
| `just` | `justfile` | Shell, Build, and Formats |
| `kdl` | - | Data, Config, and Query |
| `kt` | `kotlin`, `kts` | Application and Managed |
| `kusto` | `kql` | Data, Config, and Query |
| `lean` | `lean4` | Functional and Logic |
| `lineform` | `lf` | Docs and Diagrams |
| `liquid` | - | Web Markup and Styles |
| `lisp` | `common-lisp`, `cl`, `el`, `elisp` | Functional and Logic |
| `llvm` | `ll`, `llvm-ir` | Systems and Hardware |
| `log` | `logs` | Shell, Build, and Formats |
| `lua` | - | Scripting and Scientific |
| `luau` | - | Scripting and Scientific |
| `make` | `makefile`, `mk` | Shell, Build, and Formats |
| `matlab` | `octave` | Scripting and Scientific |
| `md` | `markdown` | Docs and Diagrams |
| `mdx` | - | Docs and Diagrams |
| `mermaid` | `mmd` | Docs and Diagrams |
| `meson` | - | Shell, Build, and Formats |
| `mojo` | - | Scripting and Scientific |
| `moonbit` | `mbt` | Functional and Logic |
| `move` | - | Application and Managed |
| `nginx` | `nginxconf` | Data, Config, and Query |
| `nim` | - | Systems and Hardware |
| `nix` | - | Scripting and Scientific |
| `nu` | `nushell` | Shell, Build, and Formats |
| `nunjucks` | `njk` | Web Markup and Styles |
| `objc` | `objective-c`, `obj-c` | Systems and Hardware |
| `objcpp` | `objective-c++`, `objective-cpp`, `obj-c++`, `mm` | Systems and Hardware |
| `ocaml` | `ml`, `mli` | Functional and Logic |
| `odin` | - | Systems and Hardware |
| `openscad` | `scad` | Systems and Hardware |
| `org` | - | Docs and Diagrams |
| `pascal` | `pas`, `delphi`, `dpr` | Systems and Hardware |
| `perl` | `pl`, `pm` | Scripting and Scientific |
| `php` | - | Application and Managed |
| `pkl` | - | Data, Config, and Query |
| `plain` | `text`, `txt`, `plaintext` | Shell, Build, and Formats |
| `po` | `pot`, `gettext` | Data, Config, and Query |
| `powershell` | `ps1`, `pwsh` | Shell, Build, and Formats |
| `prisma` | - | Data, Config, and Query |
| `prolog` | `plg`, `pro` | Functional and Logic |
| `proto` | `protobuf` | Data, Config, and Query |
| `pug` | `jade` | Web Markup and Styles |
| `puppet` | - | Data, Config, and Query |
| `purescript` | `purs` | Functional and Logic |
| `py` | `python`, `python3`, `py3`, `starlark`, `bzl`, `bazel` | Scripting and Scientific |
| `qml` | - | Application and Managed |
| `r` | - | Scripting and Scientific |
| `raku` | `perl6`, `p6` | Scripting and Scientific |
| `razor` | `cshtml` | Web Markup and Styles |
| `rb` | `ruby` | Scripting and Scientific |
| `regex` | `regexp` | Shell, Build, and Formats |
| `ron` | - | Data, Config, and Query |
| `rs` | `rust` | Systems and Hardware |
| `rst` | `restructuredtext` | Docs and Diagrams |
| `sass` | - | Web Markup and Styles |
| `scala` | `sc` | Application and Managed |
| `scheme` | `scm`, `racket`, `rkt` | Functional and Logic |
| `scss` | `less`, `postcss` | Web Markup and Styles |
| `shaderlab` | `shader` | Systems and Hardware |
| `smithy` | - | Data, Config, and Query |
| `solidity` | `sol` | Application and Managed |
| `sparql` | `rq` | Data, Config, and Query |
| `sql` | `postgres`, `postgresql`, `pgsql`, `psql`, `plsql`, `tsql`, `sqlite`, `mysql` | Data, Config, and Query |
| `ssh-config` | `ssh_config`, `sshd_config` | Data, Config, and Query |
| `stylus` | `styl` | Web Markup and Styles |
| `surrealql` | `surql` | Data, Config, and Query |
| `svelte` | - | Web Markup and Styles |
| `svg` | - | Web Markup and Styles |
| `swift` | - | Application and Managed |
| `tcl` | - | Scripting and Scientific |
| `templ` | - | Web Markup and Styles |
| `tex` | `latex` | Docs and Diagrams |
| `thrift` | - | Data, Config, and Query |
| `toml` | - | Data, Config, and Query |
| `ts` | `typescript`, `mts`, `cts` | JavaScript and TypeScript |
| `tsv` | - | Data, Config, and Query |
| `tsx` | - | JavaScript and TypeScript |
| `turtle` | `ttl` | Data, Config, and Query |
| `twig` | - | Web Markup and Styles |
| `typespec` | `tsp` | Data, Config, and Query |
| `typst` | `typ` | Docs and Diagrams |
| `v` | `vlang` | Systems and Hardware |
| `vala` | `vapi` | Application and Managed |
| `vb` | `vbnet`, `vba`, `vbs` | Application and Managed |
| `verilog` | `sv`, `systemverilog`, `system-verilog` | Systems and Hardware |
| `vhdl` | `vhd` | Systems and Hardware |
| `vim` | `viml`, `vimscript`, `vimrc` | Scripting and Scientific |
| `vue` | `vue-html` | Web Markup and Styles |
| `vyper` | `vy` | Application and Managed |
| `wat` | `wast`, `wasm` | Systems and Hardware |
| `wgsl` | - | Systems and Hardware |
| `wikitext` | `mediawiki`, `wiki` | Docs and Diagrams |
| `wit` | - | Data, Config, and Query |
| `wolfram` | `wl`, `mathematica` | Scripting and Scientific |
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
