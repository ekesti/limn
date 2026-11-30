# Languages and Themes

## Supported Languages (59)

| Group | Cargo Feature | Languages |
| --- | --- | --- |
| Systems and C-like | `lang-clike` | c, cpp, cs, dart, gleam, glsl, go, groovy, java, kt, php, rs, scala, solidity, sql, swift, wgsl, zig |
| JavaScript and TypeScript | `lang-js` | js, jsx, ts, tsx |
| Scripting | `lang-scripting` | lua, nix, py, r, rb |
| Markup and Docs | `lang-markup` | astro, css, html, md, mermaid, scss, svelte, tex, typst, vue, xml |
| Data and Config | `lang-data` | cmake, graphql, hcl, ini, json, nginx, prisma, proto, toml, yaml |
| Shell and Formats | `lang-shell` | asm, bash, bat, diff, docker, http, log, make, plain, powershell, regex |

### Canonical Names and Aliases

| Language | Aliases | Group |
| --- | --- | --- |
| `asm` | `s`, `nasm`, `assembly` | Shell and Formats |
| `astro` | - | Markup and Docs |
| `bash` | `sh`, `shell`, `zsh`, `fish`, `console` | Shell and Formats |
| `bat` | `cmd`, `batch` | Shell and Formats |
| `c` | `h` | Systems and C-like |
| `cmake` | - | Data and Config |
| `cpp` | `c++`, `cc`, `cxx`, `hpp` | Systems and C-like |
| `cs` | `csharp`, `c#` | Systems and C-like |
| `css` | - | Markup and Docs |
| `dart` | - | Systems and C-like |
| `diff` | `patch` | Shell and Formats |
| `docker` | `dockerfile` | Shell and Formats |
| `gleam` | - | Systems and C-like |
| `glsl` | `vert`, `frag` | Systems and C-like |
| `go` | `golang` | Systems and C-like |
| `graphql` | `gql` | Data and Config |
| `groovy` | `gradle` | Systems and C-like |
| `hcl` | `terraform`, `tf` | Data and Config |
| `html` | `htm` | Markup and Docs |
| `http` | - | Shell and Formats |
| `ini` | `conf`, `cfg`, `properties`, `dotenv`, `env` | Data and Config |
| `java` | - | Systems and C-like |
| `js` | `javascript`, `mjs`, `cjs` | JavaScript and TypeScript |
| `json` | `jsonc`, `json5`, `jsonl`, `ndjson` | Data and Config |
| `jsx` | - | JavaScript and TypeScript |
| `kt` | `kotlin`, `kts` | Systems and C-like |
| `log` | `logs` | Shell and Formats |
| `lua` | - | Scripting |
| `make` | `makefile`, `mk` | Shell and Formats |
| `md` | `markdown` | Markup and Docs |
| `mermaid` | `mmd` | Markup and Docs |
| `nginx` | `nginxconf` | Data and Config |
| `nix` | - | Scripting |
| `php` | - | Systems and C-like |
| `plain` | `text`, `txt` | Shell and Formats |
| `powershell` | `ps1`, `pwsh` | Shell and Formats |
| `prisma` | - | Data and Config |
| `proto` | `protobuf` | Data and Config |
| `py` | `python`, `python3` | Scripting |
| `r` | - | Scripting |
| `rb` | `ruby` | Scripting |
| `regex` | `regexp` | Shell and Formats |
| `rs` | `rust` | Systems and C-like |
| `scala` | `sc` | Systems and C-like |
| `scss` | `sass`, `less` | Markup and Docs |
| `solidity` | `sol` | Systems and C-like |
| `sql` | `postgres`, `postgresql`, `sqlite`, `mysql` | Systems and C-like |
| `svelte` | - | Markup and Docs |
| `swift` | - | Systems and C-like |
| `tex` | `latex` | Markup and Docs |
| `toml` | - | Data and Config |
| `ts` | `typescript`, `mts`, `cts` | JavaScript and TypeScript |
| `tsx` | - | JavaScript and TypeScript |
| `typst` | `typ` | Markup and Docs |
| `vue` | - | Markup and Docs |
| `wgsl` | - | Systems and C-like |
| `xml` | `svg`, `plist` | Markup and Docs |
| `yaml` | `yml` | Data and Config |
| `zig` | - | Systems and C-like |

## Built-in Themes (26)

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
