# Limn Bytecode VM Architecture

Limn compiles declarative specs for all 59 built-in languages (plus 2 internal sub-grammars for shell argument and Makefile recipe contexts) and all language-detection rules into compact bytecodes and pre-compiled dispatch tables executed by a uniform, allocation-free scanner VM across Go, Rust, TypeScript, and Zig. There are zero handwritten language parsers in any target runtime.

## Directory Layout and Dependency DAG

Dependencies flow strictly downward from declarative sources to the multi-target compiler, then into independent target runtimes:

```
grammars/                   Declarative language and detection sources (TypeScript)
  clike.ts / js.ts /        Systems/C-like, JS/TS/JSX/TSX, Scripting languages
  scripting.ts
  data/{config,schema}.ts   TOML, INI, JSON, YAML, GraphQL, Proto, HCL, Prisma, Nginx, CMake
  markup/{html,markdown,    HTML/XML/Vue/Svelte/Astro, Markdown, CSS/SCSS, TeX/Typst/Mermaid
          css,docs}.ts
  shell/{posix,terminal,    Bash/Docker/Make, PowerShell/Bat/Asm, Plain/Diff/Regex/Log/HTTP
         formats}.ts
  detect.ts / detect_model.json / index.ts  Detection model (59 languages) and grammar index

themes/                     Declarative color palettes
  index.ts

tools/
  compiler/                 Multi-target compiler (Bun / TypeScript)
    index.ts                CLI entrypoint wiring grammars + themes -> bytecode -> emitters
    dsl/                    Pure authoring layer (ir.ts, pat.ts, rules.ts, code-lang.ts)
    bytecode/               Pure compiler layer (pat.ts, dispatch.ts, encode.ts)
    emit/                   Target emitters (common.ts, go.ts, rust.ts, ts.ts, zig.ts)
  detect/                   Offline language-detection training toolchain & Go highlight scorer
  release.ts                Version check, bump, and local release helper

Runtime targets             Pure modular VM runtimes (format, compile, scan, exec, quoted, pat):
  Go:         internal/vm/*.go            -> detect_gen.go, lang/{grammars,lang}_gen.go, theme/themes_gen.go, cmd/limn/ext_gen.go
  Rust:       rust/src/vm.rs + vm/*.rs    -> rust/src/generated.rs + generated/{detect,grammars,lang,themes}.rs
  TypeScript: js/src/vm/*.ts              -> js/src/generated/{detect,grammars,lang,themes}.ts
  Zig:        zig/src/vm.zig + vm/*.zig   -> zig/src/generated/{detect,grammars,lang,themes}.zig
```

Each VM runtime is split into 6 focused modules mirroring each other across all 4 targets (`format`/`vm.rs`, `compile`, `scan`, `exec`, `quoted`, `pat`), depends only on its sibling core primitives (`token`, `wordtable`, `cursor`, `engine`), and never imports from `lang/`. In Go, `internal/vm` avoids package-level `init()` and initializes grammars lazily via `OnceGrammar`. In Zig, `makeVMGrammar` decodes bytecode into static `.rodata` entirely at `comptime`.

## Instruction Set and Mode Transitions

A `LangSpec` consists of word tables, a deduplicated and pruned rule pool, a deduplicated pattern bytecode buffer (`patCode`), and up to 128 modes. The scanner maintains a mode index, a 64-entry mode stack, and a `lineStart` boolean.

### 6 Pure Bytecode Opcodes (`VMOp`)

| Op | Purpose | Notes |
| --- | --- | --- |
| `Lit` | Fixed literal match | Optional case-folding, trailing-whitespace check, and next-byte mask |
| `Word` | Identifier, key, or bareword scan | Uses char-class masks, `WordTable`, optional call-paren/bang-macro detection, `wordTrans`, and 1-byte guard-masked `prePat`/`afterPat`/`kwdCallPat` lookaheads |
| `Number` | Standard numeric literal scan | Optional dot-leading floats and non-ident boundary check |
| `Quoted` | Delimited strings and chars | Single-pass scan; supports escapes, raw, multiline, triple quotes, prefixes, and `key:` detection |
| `Comment` | Line and block comments | Optional nested balancing and `TODO`/`FIXME` highlighting |
| `Pat` | Language-agnostic PEG pattern | Backtracking micro-VM (`PatOp`) for multi-part spans, structured literals, dynamic embeds, regexes, escapes, variable-length delimiters, balanced blocks, and fenced blocks |

### Language-Agnostic Pattern Micro-VM (`PatOp`)

Rather than adding language-specific branches or special-case opcodes to the host VM, structured constructs (Markdown fenced code blocks and inline code spans, HTML `<script>`/`<style>` embeds, Svelte/Astro/JSX brace expressions, Dockerfile line continuations, HTTP payload sniffing, log timestamps, inline `/regex/flags`, Lua `--[=[...]=]`, Rust `r#"..."#`, C++ `R"delim(...)delim"`, Batch `%VAR%`, and JS/TS arrow-function lookahead) compile into `patCode` using 28 generic micro-opcodes:

`Ret`, `Lit`, `LitFold`, `Class`, `NotClass`, `Span`, `SpanNot`, `AnyUtf8`, `Assert`, `Choice`, `Commit`, `Jump`, `Look`, `Mark`, `Emit`, `Embed`, `Balanced`, `Until`, `CapRun`, `ScanCapClose`, `LineContLimit`, `SetLimit`, `TableBranch`, `StdNum`, `NotInLine`, `SkipToLimit`, `ScanEscape`, `EmitTable`.

`runPat` uses fixed mark slots (`[8]`), compact `u32` backtrack frames (`[8]`), and deferred action buffers (`[8]`) so failed branches roll back cleanly with zero heap allocations. In TypeScript, a small reusable scratch-frame pool preserves zero allocations across re-entrant `Embed` calls. Common hot cases are short-circuited in place without recursion or backtracking:

- 1-op `Look` bodies (`Class`/`Lit` followed by `Ret`) are evaluated inline.
- `Choice` immediately followed by `Lit` peeks the literal's first byte and jumps directly to `failOff` on mismatch without pushing a backtrack frame.
- `Lit` and `LitFold` are split so case-sensitive 1-byte literals compare inline.

### Mode Stack Transitions

Every rule, per-word `wordTrans`, mode `newlineTrans`, and mode `defaultTrans` encodes one transition (`VMTransOp`):

- `Stay` (`0`): keep current mode and stack.
- `Set` (`1`, `mode`): replace active mode without changing stack depth.
- `Push` (`2`, `mode`) / `PushRet` (`7`, `mode`, `retMode`): push current mode (or an explicit return mode) and enter `mode`.
- `Pop` (`3`, `fallback`): pop stacked mode, falling back to `fallback` if empty.
- `Reset` (`4`, `mode`): clear the stack and jump to `mode`.
- `ResetIfEmpty` (`5`, `mode`): jump to `mode` only when stack depth is `0`.
- `PopReconsume` (`6`): pop stacked mode without advancing `i` so the current byte is re-evaluated in the restored mode.
- `SetReconsume` (`8`, `mode`): switch to `mode` without advancing `i` so the current byte is re-evaluated in `mode`.

## Bytecode Wire Format

`tools/compiler/bytecode/` validates the mode graph, compiles each mode's 256-entry dispatch table and fast-path metadata at build time, prunes rules absorbed into fast actions, and encodes each language into dense pools (`strings`, `masks`, `embeds`, `patCode`, `code`) plus `tables`:

1. Header: `[numRules, numModes]`.
2. Rule records (`0..numRules - 1`): `[op, hdr, prevNot?, boundaryMaskIdx?, trans?, ...opPayload]`. Rule shapes and `PatNode` subtrees are structurally deduplicated across modes.
3. Mode records (`0..numModes - 1`): `[mflags, defaultKind?, newlineTr?, defaultTr?, fastIdentIdx?, identGuard?, litGuards?, fastQuoted?, numTrans?, singleLits, chains, rleAction256]`. Mode `0` is the initial root mode.

Runtimes only decode the pre-compiled tables into memory (or `.rodata` in Zig) and expand helper lookup tables (`fi.cont[256]`, `fq.stop[256]`, and split `wordTrans` / `nonTableWordTrans` first-byte masks).

## Pre-Compiled 256-Byte Dispatch

Each mode carries a compiler-generated `action[256]` table dispatched by a single dense `switch`/`match` in `scanVM`:

1. **Tag `0` (`SkipWS`) / Tag `1` (`SkipWSNL`)**: Skip horizontal whitespace (and `\n` when the mode has no newline state change) with a fast `c > ' '` exit.
2. **Tag `2` (`DefaultRun`) / Tag `3` (`Newline`)**: Consume maximal runs of unmatched bytes as `defaultKind` or handle newline transitions.
3. **Tag `4` (`IdentSimple`)**: Tight inline identifier scan (`fi.cont[256]`) for plain word rules without `prePat`/`afterPat`/`kwdCallPat`, handling `WordTable` lookups, call-paren/bang-macro detection, and masked `wordTrans`.
4. **Tag `5` (`IdentFast`)**: Full inline identifier scan supporting `prePat`, `afterPat`, and `kwdCallPat` lookaheads.
5. **Tag `6` (`IdentGuard`)**: Conditional identifier fast path checking prefix-string guards (such as Rust `b`/`c`/`r`, Python `f`/`r`/`b`/`u`, or C++ `R`/`L`/`u`/`U` prefixed literals) before falling through to `IdentSimple`/`IdentFast`.
6. **Tag `7` (`NumberFast`)**: Standard numeric literal scan inlined directly inside `scanVM`.
7. **Tag `8` (`PopReconsume`)**: Pop or switch one-shot lookahead modes (`afterDot`, `typeExpect`, `ppInclude`, `lineStart`) on mismatch without consuming the byte.
8. **Tags `9..10` (`QuotedFast0` / `QuotedFast1`)**: Unconditional single-rule `Quoted` string/char scan inlined in `scanVM`. Raw strings scan via `IndexByte`/`memchr`/`indexOf`; non-raw strings scan a precomputed 256-byte `stop` table (`quote`, `\`, and `\n` if single-line) and split escapes only from the first `\` onward with zero rescanning.
9. **Tag `11` (`LitGuard`)**: Pre-compiled second-byte guard for multi-rule punctuation bytes whose fallback is a 1-byte literal (such as `.`, `/`, `=`, `+`, `-`, `<`, `(`). If the next byte is not in the rule chain's second-byte mask, the fallback literal is emitted immediately without invoking `execRule`.
10. **Tags `12..28` (`EmitSingleBase + kind`) & `29..44` (`EmitTransBase + slot`)**: Unconditional single-byte token coalescing (`{`, `}`, `;`) and single-byte literals with mode transitions (`,`, `[`, `]`, `:`).
11. **Tags `45..159` (`DirectBase + rIdx`) & `160..255` (`ChainBase + cIdx`)**: Direct single-rule dispatch or deduplicated candidate chain evaluated via `execRule`.

## Core Primitives (`WordTable` and `Emitter`)

- **`WordTable`**: Open-addressed power-of-two hash table using a 32-bit `tag = c0 | (cm << 8) | (cl << 16) | (n << 24)` (`0` = empty). Words up to 3 bytes resolve directly from the tag without touching the string blob, collisions reject in one integer compare, and lookups operate directly on byte slices (or `(src, start, end)` spans in TypeScript) with zero allocations.
- **`Emitter`**: Buffers up to 256 tokens before flushing to the sink, coalescing adjacent same-kind tokens, filling uncovered gaps with `defaultKind`, and clipping out-of-order overlaps cleanly.

## Unified Language Detection

`grammars/detect.ts` loads `grammars/detect_model.json` (trained offline via `tools/detect/`) along with shebang and unambiguous header fast paths across all 59 languages. `tools/compiler/` hashes feature keys with FNV-1a (`u32`, verified collision-free at compile time), sorts them ascending, and emits static `u32`/`u16`/`u8` + packed `int8` tables (`detect_gen.go`, `rust/src/generated/detect.rs`, Base64-encoded `js/src/generated/detect.ts`, and `zig/src/generated/detect.zig`). All four runtimes share the same single-pass `<= 4 KB` scanner and pure-integer L2 scoring formula (`Detect` and `DetectIn`) with zero heap allocations in Go, Rust, and Zig.

## Adding a New Language

1. Add a `LangSpec` (using `tools/compiler/dsl/index.ts`) to the appropriate file under `grammars/`.
2. Add training data and retrain the detector via `uv run --project tools/detect limn-detect add-lang <lang> ...` (updates `grammars/detect_model.json`).
3. Run `just gen` to regenerate bytecode tables, registries, and detection tables across all 4 targets.
4. Add a golden fixture in `fixtures/tokens/` and run `just check`.
