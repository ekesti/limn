# Limn Bytecode VM Architecture

Limn compiles declarative specs for all built-in languages (plus 2 internal sub-grammars for shell argument and Makefile recipe contexts) and all language-detection rules into compact bytecodes and pre-compiled dispatch tables executed by a uniform, allocation-free scanner VM across Go, Rust, TypeScript, and Zig. There are zero handwritten language parsers in any target runtime.

## Three-Layer Compiler Pipeline and Directory Layout

Dependencies flow strictly downward from the declarative Frontend DSL, through static analysis and lowering, into Backend VM IR v3, group-shared flat byte pools, bytecode encoding, and the 4 independent target runtimes:

```
syntax/                     Declarative Frontend DSL (TypeScript)
  langs/                    Flat per-language files (<lang>.ts, auto-discovered)
  dsl/                      Declarative authoring primitives & language-family templates
    charset.ts              256-byte CharSet algebra (cs.*)
    words.ts                Named WordTable declarations (words(...))
    pattern.ts              Tree-structured Pattern AST (p.*, .emit/.classify/.embed)
    rules.ts                Core rule constructors (lit, ident, number, string, comment, rule)
    helpers.ts              Reusable mode/rule helpers (sigil, barewordRule, ...)
    lang.ts                 defineLang / ModeRef / Trans builder
    families/               Reusable family templates (code.ts, css.ts, html.ts, js*.ts)

themes/                     Declarative color palettes
  index.ts

tools/
  compiler/                 Multi-target compiler (Bun / TypeScript)
    index.ts                CLI entrypoint wiring syntax + themes -> lower -> bytecode -> emitters
    ir.ts                   Backend VM IR v3 contract (RangeMask, VMOp, PatOp, LangSpec)
    grammars.ts             Auto-discovers syntax/langs/*.ts and lowers each via lower/
    lower/                  Lowering & static analysis layer
      first.ts              Sound FIRST-byte static analysis (eliminates manual trigger masks)
      lower.ts              Lowers SyntaxLang -> LangSpec (auto tables, ModeRefs, mark slots)
    detect.ts               Detection rule compiler loading tools/detect/model.json
    bytecode/               Pure bytecode compiler (pat.ts, dispatch.ts, encode.ts)
    emit/                   Target emitters (common.ts, go.ts, rust.ts, ts.ts, zig.ts)
  detect/                   Offline language-detection training toolchain, Go scorer, and model.json
  snap.ts                   Golden token snapshot generator and checker (fixtures/snapshots/)
  verify.ts                 Cross-runtime parity runner across JS, Go, Rust, and Zig
  release.ts                Lockstep version check, bump, and local release helper

Runtime targets             Pure modular VM runtimes (format, compile, scan, exec, quoted, pat):
  Go:         internal/vm/*.go            -> detect_gen.go, lang/{grammars,lang}_gen.go, theme/themes_gen.go, cmd/limn/ext_gen.go
  Rust:       rust/src/vm.rs + vm/*.rs    -> rust/src/generated.rs + generated/{detect,grammars,lang,themes}.rs
  TypeScript: js/src/vm/*.ts              -> js/src/generated/{detect,grammars,lang,themes}.ts
  Zig:        zig/src/vm.zig + vm/*.zig   -> zig/src/generated/{detect,grammars,lang,themes}.zig

integrations/               Zero-core-dependency framework adapters:
  js/{rehype,markdown-it,marked}/         @limn-hl/* npm packages (root Bun workspace)
  go/goldmarklimn/                        goldmark Extender module
  rust/{limn-ratatui,limn-pulldown-cmark}/  Ratatui and pulldown-cmark crates (root Cargo workspace)
```

Each VM runtime is split into 6 focused modules mirroring each other across all 4 targets (`format`/`vm.rs`, `compile`, `scan`, `exec`, `quoted`, `pat`), depends only on its sibling core primitives (`token`, `wordtable`, `cursor`, `engine`), and never imports from `lang/`. In Go, `internal/vm` avoids package-level `init()` and initializes grammars and group pools lazily via `OnceGrammar` and `Pool.compiledMasks()`. In Rust, `Pool` compiles masks once per `lang-*` feature group via `OnceLock`. In Zig, `compilePoolComptime` and `makeVMGrammar` decode group pools and grammars into static `.rodata` at `comptime`. In TypeScript, `oncePool` and `onceGrammar` decode pools and grammars lazily while keeping every group tree-shakeable.

## Frontend Declarative DSL and Lowering

Grammar authors write pure declarative specs using `defineLang` and never manage trigger byte masks, character-class bitfields, integer table indices, raw mode strings, or manual mark slots:

- **`CharSet` (`cs`)**: Immutable 256-byte set algebra (`cs.identStart`, `cs.identCont`, `cs.hyphenIdent`, `cs.of(...)`, `cs.not(...)`, `.union()`, `.exclude()`, `.invert()`) compiled directly to canonical sorted inclusive byte-range masks (`RangeMask`).
- **`WordTable` (`words`)**: Named keyword/type/constant tables passed by reference to `ident()`, `.classify()`, and `p.classifySpan()`, automatically collected and deduplicated during lowering.
- **Tree-Structured `Pattern` (`p`)**: Fluent semantic decorators (`.emit()`, `.classify()`, `.embed()`, `.embedMode()`, `.embedLookup()`) and explicit-capture structural combinators (`p.delimited`, `p.fenced`, `p.inlineDelim`, `p.heredoc`, `p.balanced`, `p.until`, `p.indentBlock`). Lowering allocates internal mark slots automatically.
- **Typed `ModeRef` Handles**: `g.mode("name")`, `g.expect("name", ...)`, `g.expectIdent("name", ...)`, `g.delimPair(...)`, `g.interpString(...)`, `g.afterDot(...)` validate every transition target at compile time.
- **Automatic FIRST-Byte Inference (`tools/compiler/lower/first.ts`)**: Statically computes the trigger mask (`firstMask`) for every `rule(pattern)` and the 1-byte `guardMask` for every `Word` lookahead check, including sound narrowing through `p.look()` and single-byte `p.notLook()`.

## Backend VM IR v3 Instruction Set

After lowering, languages are grouped by their `lang-*` feature group into 9 group-shared flat byte pools (plus a standalone pool for cross-group `regex`). Each `Pool` holds deduplicated `strings` (`<= 254`, `u8` indexed), `masks` (`<= 254`, `u8` indexed, compiled once per group into `[4]u64` bitmasks in Go/Rust/Zig and `Uint8Array(256)` in TS), `patCode`, and shared matcher `ruleCode`. Each language spec stores only its `pool` reference, language-specific `tables`, direct `embeds`, and compact `code` for rules and up to 128 modes.

At runtime, rules are stored in 6 compact typed pools (`lits`, `words`, `nums`, `quoted`, `comments`, `pats`) indexed by a 2-byte `RuleRef` (`op`, `sub`), referencing masks by 1-byte `u8` indices (`0xff` = none) instead of embedding 32-byte masks per rule. `CompiledMode` keeps only the 256-byte `action` table, compact fast-path indices (`fastIdentIdx`, `fastQuotedIdx[2]`, `identGuardMask`, `numSuffixMask`), and sparse slices (`guardChain`, `litGuards`, `fastSingle`, `chains`) allocated only for modes that use them.

### 6 Core Rule Opcodes + 2 Shared-Ref Tags (`VMOp`)

| Op | Purpose | Notes |
| --- | --- | --- |
| `Lit` (`0`) | Fixed literal match | Optional case-folding, trailing-whitespace check, and next-byte mask |
| `Word` (`1`) | Identifier, key, or bareword scan | Uses `contMask` index, `WordTable`, optional call-paren detection, `wordTrans` (with bloom-filter tag mask), `kindTrans`, and up to 3 unified `checks` (`BeforeTable`, `OnTableHit`, `OnFallback`, optional `consume`/`noSpace`) with auto-inferred 1-byte guard masks |
| `Number` (`2`) | Standard numeric literal scan | Optional dot-leading floats and language-defined `suffix` pattern with auto-inferred 1-byte guard mask |
| `Quoted` (`3`) | Delimited strings and chars | Orthogonal 2-bit `escapeMode` (`0=None`, `1=BackslashSkip`, `2=Backslash`, `3=Doubled`), plus `multiline`, `triple`, `prefix`/`prefixFold`, and precomputed 1-byte `stopMask` against a shared 256-byte `quoteClass` table |
| `Comment` (`4`) | Line and block comments | Optional nested balancing |
| `Pat` (`5`) | Language-agnostic PEG pattern | Backtracking micro-VM (`PatOp`) for multi-part spans, structured literals, dynamic embeds, regexes, escapes, variable-length delimiters, balanced blocks, heredocs, indented blocks, and fenced blocks |
| `SharedRef` (`6`) / `SharedRefTrans` (`7`) | Group-shared matcher reference | 3-byte (or 5-byte with transition) reference into `Pool.ruleCode` for matchers reused across languages in the same group |

Every rule header supports `AtLineStart`, a unified `PrevMask` (with optional `PrevInvert` flag), and an optional mode transition.

### Language-Agnostic Pattern Micro-VM (`PatOp`)

Structured constructs (Markdown/Typst fenced code blocks, Markdown inline code spans, HTML `<script>`/`<style>` embeds, Svelte/Astro/JSX brace expressions, Dockerfile line continuations, HTTP payload sniffing, log timestamps, inline `/regex/flags`, Lua `--[=[...]=]`, Rust `r#"..."#`, C++ `R"delim(...)delim"`, Bash heredocs, YAML block scalars, Batch `%VAR%`, and JS/TS arrow-function lookahead) compile into `patCode` using 24 orthogonal micro-opcodes:

`Ret`, `Lit`, `LitFold`, `Class`, `Span`, `AnyUtf8`, `Assert`, `Choice`, `Commit`, `Jump`, `Look`, `Mark`, `Emit`, `EmitTable`, `Embed`, `Balanced`, `Until`, `ScanFenceClose`, `ScanDelimClose`, `ScanLineClose`, `ScanIndentBlock`, `SetLimit`, `StdNum`, `ScanEscape`.

All `Class` and `Span` operations use unified 256-bit masks (negation is simply the complemented mask at compile time). `Embed` supports four target modes (`0 = direct` statically linked grammar, `1 = lookup` by constant name, `2 = captureSlice` dynamic lookup from captured marks, `3 = selfMode` recursive scan starting at another mode in the current `CompiledVM`). Dynamic-delimiter scanners (`ScanFenceClose`, `ScanDelimClose` with optional single-line inline mode, `ScanLineClose`, `ScanIndentBlock`) take explicit mark-slot operands with zero implicit global capture state.

`runPat` uses fixed mark slots (`[16]`), compact `u32` backtrack frames (`[16]`), and deferred action buffers (`[16]`, stably sorted by span start on `Ret`) so failed branches roll back cleanly with zero heap allocations. In TypeScript, a small reusable scratch-frame pool preserves zero allocations across re-entrant `Embed` calls. Common hot cases are short-circuited in place without recursion or backtracking:

- 1-op `Look` bodies (`Class`/`Lit` followed by `Ret`) are evaluated inline.
- `Choice` immediately followed by `Lit` peeks the literal's first byte and jumps directly to `failOff` on mismatch without pushing a backtrack frame.
- `Lit` and `LitFold` are split so case-sensitive 1-byte literals compare inline.

### Mode Stack Transitions

Every rule, per-word `wordTrans`, mode `newlineTrans`, and mode `defaultTrans` encodes one of 7 clean transitions (`VMTransOp`):

- `Stay` (`0`): keep current mode and stack.
- `Set` (`1`, `mode`): replace active mode without changing stack depth.
- `Push` (`2`, `mode`) / wire `PushRet` (`6`, `mode`, `retMode`): push current mode (or an explicit return mode) and enter `mode`.
- `Pop` (`3`, `fallback`): pop stacked mode, falling back to `fallback` if empty.
- `Reset` (`4`, `mode`): clear the stack and jump to `mode`.
- `PopReconsume` (`5`): pop stacked mode without advancing `i` so the current byte is re-evaluated in the restored mode.
- `SetReconsume` (`7`, `mode`): switch to `mode` without advancing `i` so the current byte is re-evaluated in `mode`.

## Bytecode Wire Format

`tools/compiler/bytecode/` validates the mode graph, compiles each mode's 256-entry dispatch table and fast-path metadata at build time, prunes rules absorbed into fast actions, deduplicates shared pools and matcher records per language group, and encodes each language into:

1. Header: `[numRules, numModes]`.
2. Rule records (`0..numRules - 1`): either an inline rule `[op, hdr, prevMaskIdx?, trans?, ...opPayload]` or a group-shared matcher reference `[SharedRef, offLo, offHi]` / `[SharedRefTrans, offLo, offHi, trans]`.
3. Mode records (`0..numModes - 1`): `[mflags, defaultKind?, newlineTr?, defaultTr?, fastIdentIdx?, identGuard?, litGuards?, fastQuoted?, fastNum?, singleLits, chains, actionDeltaOrRLE]`. Mode `0` is the initial root mode. Count bytes with bit 7 set (`0x80 | baseMode`) reuse unchanged `guardChain`/`litGuards`, `fastSingle`, or `chains` slices from an earlier mode, and `action[256]` uses delta patching (`[0, baseMode, nPatches, ...]`) whenever smaller than RLE.

Runtimes only decode the pre-compiled tables into typed rule slices and sparse `CompiledMode` structs (or static `.rodata` in Zig) with zero per-mode 256-byte helper copies.

## Pre-Compiled 256-Byte Dispatch

Each mode carries a compiler-generated `action[256]` table dispatched by a single dense `switch`/`match` in `scanVM`:

1. **Tag `0` (`SkipWS`) / Tag `1` (`SkipWSNL`)**: Skip horizontal whitespace (and `\n` when the mode has no newline state change) with a fast `c > ' '` exit.
2. **Tag `2` (`DefaultRun`) / Tag `3` (`Newline`)**: Consume maximal runs of unmatched bytes as `defaultKind` or handle newline transitions.
3. **Tag `4` (`IdentSimple`)**: Tight inline identifier scan referencing `cm.words[m.fastIdentIdx]` directly for plain word rules without post-word `checks`, handling `WordTable` lookups, call-paren detection, and bloom-filtered `wordTrans`.
4. **Tag `5` (`IdentFast`)**: Dispatches directly to the shared `execWord` handler on `cm.words[m.fastIdentIdx]` supporting unified `checks` (`BeforeTable`, `OnTableHit`, `OnFallback`).
5. **Tag `6` (`IdentGuard`)**: Conditional identifier fast path checking prefix-string guards (such as Rust `b`/`c`/`r`, Python `f`/`r`/`b`/`u`, or C++ `R` prefixed literals) before falling through to `IdentFast`.
6. **Tag `7` (`NumberFast`)**: Standard numeric literal scan inlined directly inside `scanVM`.
7. **Tag `8` (`PopReconsume`)**: Pop or switch one-shot lookahead modes (`afterDot`, `typeExpect`, `ppInclude`, `lineStart`) on mismatch without consuming the byte.
8. **Tags `9..10` (`QuotedFast0` / `QuotedFast1`)**: Unconditional single-rule `Quoted` string/char scan referencing `cm.quoted[m.fastQuotedIdx[slot]]`. Raw strings (`EscNone`) scan via `IndexByte`/`memchr`/`indexOf`; backslash strings scan a single global 256-byte `quoteClass` table using the rule's precomputed `stopMask` and hand off to unified `scanQuotedBackslash` only on the first `\`.
9. **Tag `11` (`LitGuard`)**: Pre-compiled second-byte guard for multi-rule punctuation bytes whose fallback is a 1-byte literal (such as `.`, `/`, `=`, `+`, `-`, `<`, `(`). If the next byte is not in the rule chain's second-byte mask, the fallback literal is emitted immediately without invoking `execRule`.
10. **Tags `12..28` (`EmitSingleBase + kind`) & `29..44` (`EmitTransBase + slot`)**: Unconditional single-byte token coalescing (`{`, `}`, `;`) and single-byte literals with mode transitions (`,`, `[`, `]`, `:`).
11. **Tags `45..159` (`DirectBase + rIdx`) & `160..255` (`ChainBase + cIdx`)**: Direct single-rule dispatch or deduplicated candidate chain evaluated via `execRule`.

## Core Primitives (`WordTable` and `Emitter`)

- **`WordTable`**: Open-addressed power-of-two hash table using a 32-bit `tag = c0 | (cm << 8) | (cl << 16) | (n << 24)` (`0` = empty). Words up to 3 bytes resolve directly from the tag without touching the string blob, collisions reject in one integer compare, and lookups operate directly on byte slices (or `(src, start, end)` spans in TypeScript) with zero allocations.
- **`Emitter`**: Buffers up to 256 tokens before flushing to the sink, coalescing adjacent same-kind tokens, filling uncovered gaps with `defaultKind`, and clipping out-of-order overlaps cleanly.

## Incremental Checkpoints and Embedded Resumption

Incremental scanning (`scan_from` / `ScanFrom` / `scanFrom`) hooks directly into the VM loop and `Emitter` without changing compiled grammar bytecode:

- **Zero-overhead default path**: when checkpoint collection is inactive (`tokenize`, `each_token`, or resuming with no checkpoint callback in Go/JS/Zig), `has_cp` is `false` and `SkipWSNL` / `DefaultRun` run unaltered across newlines.
- **Flush-before-checkpoint**: when `has_cp` is `true`, `SkipWSNL` and `DefaultRun` stop at `'\n'`, and `scanVMRange` emits a checkpoint at the start of the next line (`i > 0 && src[i - 1] == '\n' && line_start`, deduplicated across `Reconsume` transitions). `emitCheckpoint` calls `fillGap(absPos)` and `flushAll()` before invoking the user callback so returning `false` never drops or overshoots tokens past `absPos`.
- **Resumed boundary semantics**: a scan resumed at `base_offset > 0` (or inside a resumed embedded block) sets `Emitter.resumed = true`. At `pos == 0` of a resumed slice, `checkRuleHdr` evaluates `PrevMask` against a virtual `'\n'` and `PatOp::Assert(2)` (`atStart`) evaluates to `false`, matching full-document scanning.
- **Tier 2 embedded frames**: when a pattern rule executes a tracked block embed (`PatOp::Until` non-inclusive, `PatOp::ScanFenceClose`, or `PatOp::ScanLineClose`) followed by an `Embed` action (`Direct`, `Lookup`, or `SelfMode`), the post-rule outer `(mode, stack)`, close condition, and embed target are pushed onto the active frame stack for the duration of the child scan. Untracked inline embeds (regexes, backticks, inline spans) increment a suppression counter so no unsound mid-construct checkpoints are emitted. On resume, `resumeEmbedded` locates the active frame's close boundary in `tail`, recursively resumes the child scanner on `[0..bodyEnd)`, emits any closing delimiter token `[bodyEnd..closeEnd)`, and continues scanning the outer language from `closeEnd` in the restored outer mode and stack.
- **Compact representation and safety**: root-level checkpoints at `startMode` with an empty stack and no active embed frames normalize to the initial sentinel (`Checkpoint::initial()` / `Checkpoint{}` / `Checkpoint.INITIAL` / `.initial`). Rust stores up to 6 stack bytes inline (16 bytes total, boxing `CheckpointExtra` only for deep stacks or embeds); Go stores up to 6 stack bytes inline with an unexported `extra` string so native `==` works everywhere; TypeScript caches a canonical equality key on immutable `Checkpoint` instances; Zig uses a fixed-capacity zero-allocator value struct (falling back to checkpoint suppression if nesting exceeds capacity). Resuming validates mode, string, and embed indices against the active `CompiledVM` so passing a checkpoint from another grammar cannot index out of bounds.

## Unified Language Detection

`tools/compiler/detect.ts` loads `tools/detect/model.json` (trained offline via `tools/detect/`, `41kb` tier: `56.1 KB` static `.rodata` in native targets, `47.0 KB` gzipped in JS; `96.7%` highlight-equivalence / `88.6%` exact accuracy on repo-disjoint tests) along with shebang and unambiguous header fast paths across all built-in languages. `tools/compiler/` hashes feature keys with FNV-1a (`u32`, verified collision-free at compile time), sorts them ascending, and emits static `u32`/`u16`/`u8` + packed `int8` tables (`detect_gen.go`, `rust/src/generated/detect.rs`, Base64-encoded `js/src/generated/detect.ts`, and `zig/src/generated/detect.zig`). All four runtimes share the same single-pass `<= 4 KB` scanner and pure-integer L2 scoring formula (`Detect` and `DetectIn`) with zero heap allocations in Go, Rust, and Zig.

For step-by-step instructions on adding languages, adding themes, running cross-runtime verification, or releasing, see [`CONTRIBUTING.md`](../CONTRIBUTING.md).
