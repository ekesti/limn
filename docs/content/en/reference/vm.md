+++
title = "Bytecode VM Architecture"
description = "Compiler pipeline, declarative DSL, V2 bytecode wire format, 28-opcode PatOp micro-VM, incremental checkpoints, and offline detection."
+++

# Limn Bytecode VM Architecture

Limn compiles declarative specs for all built-in languages (plus 2 internal sub-grammars for shell argument and Makefile recipe contexts) and all language-detection rules into compact bytecodes executed by a uniform, allocation-free scanner VM across Go, Rust, TypeScript, and Zig. There are no handwritten language parsers in any target runtime.

## Compiler Pipeline and Directory Layout

Dependencies flow strictly downward from the declarative Frontend DSL, through static analysis and lowering, into Backend VM IR, group-shared flat pools, declarative V2 bytecode encoding, and the 4 target runtimes:

```text
syntax/                     Declarative Frontend DSL (TypeScript)
  langs/                    Flat per-language files (<lang>.ts, auto-discovered)
  dsl/                      Declarative authoring primitives and language-family templates
    builder.ts              defineLang / ModeRef / Trans builder
    charset.ts              256-byte CharSet algebra (cs.*)
    constructs.ts           Shared multi-mode constructs (cPreproc, bracketAttr, softDemoteCheck, ...)
    escape.ts               Orthogonal escape specs (esc.*)
    helpers.ts              Reusable rule helpers (sigil, barewordRule, charLiteral, regexLiteral, ...)
    heredoc.ts              Heredoc builder (heredoc(...))
    interp.ts               String interpolation specs (interp.*)
    pattern.ts              Tree-structured Pattern AST (p.*, .emit/.classify/.embed)
    rules.ts                Core rule constructors (lit, ident, identRule, number, string, comment, rule)
    skip.ts                 Balanced-block skip builder (skip())
    words.ts                Named WordTable declarations (words(...))
    families/               Reusable family templates (code.ts, css.ts, html.ts, js*.ts, jsx.ts, lisp.ts, regex-code.ts)

themes/                     Declarative color palettes
  index.ts

tools/
  compiler/                 Multi-target compiler (Bun / TypeScript)
    index.ts                CLI entrypoint wiring syntax + themes -> lower -> bytecode -> emitters
    ir.ts                   Backend VM IR contract (RangeMask, RuleDef, PatNode, LangSpec)
    vm-format.ts            V2 wire-protocol opcodes and flags (VMOp, PatOp, VMTransOp)
    grammars.ts             Auto-discovers syntax/langs/*.ts and lowers each via lower/
    lower/                  Lowering, FIRST-byte inference, and static linting
      first.ts              Sound FIRST-byte static analysis (eliminates manual trigger masks)
      lower.ts              Lowers SyntaxLang -> LangSpec (auto tables, ModeRefs, mark slots)
      validate.ts           Mode-graph reachability and rule-shadowing checks
    detect.ts               Detection rule compiler loading tools/detect/model.json
    bytecode/               V2 bytecode compiler (pat.ts, pool.ts, encode.ts)
    emit/                   Target emitters (common.ts, go.ts, rust.ts, ts.ts, zig.ts)
  detect/                   Offline language-detection training toolchain, Go scorer, and model.json
  snap.ts                   Golden token snapshot generator and checker (fixtures/snapshots/)
  verify.ts                 Cross-runtime parity runner across JS, Go, Rust, and Zig
  release.ts                Lockstep version check, bump, and local release helper

Runtime targets             Modular VM runtimes (format, compile, scan, exec, quoted, pat):
  Go:         internal/vm/*.go            -> detect_gen.go, lang/{grammars,lang}_gen.go, theme/themes_gen.go, cmd/limn/ext_gen.go
  Rust:       rust/src/vm.rs + vm/*.rs    -> rust/src/generated.rs + generated/{detect,grammars,lang,themes}.rs
  TypeScript: js/src/vm/*.ts              -> js/src/generated/{detect,grammars,lang,themes}.ts
  Zig:        zig/src/vm.zig + vm/*.zig   -> zig/src/generated/{detect,grammars,lang,themes}.zig

integrations/               Zero-core-dependency framework adapters:
  js/{rehype,markdown-it,marked}/         @limn-hl/* npm packages (root Bun workspace)
  go/goldmarklimn/                        goldmark Extender module
  rust/{limn-ratatui,limn-pulldown-cmark}/  Ratatui and pulldown-cmark crates (root Cargo workspace)
```

Each VM runtime is split into 6 focused modules mirroring each other across all 4 targets (`format`/`vm.rs`, `compile`, `scan`, `exec`, `quoted`, `pat`), depends only on its sibling core primitives (`token`, `wordtable`, `cursor`, `engine`), and never imports from `lang/`. In Go, `internal/vm` avoids package-level `init()` and initializes grammars and pools lazily via `OnceGrammar` and `Pool.compiledMasks()`. In Rust, `Pool` compiles masks once per `lang-*` feature group via `OnceLock`. In Zig, `compilePoolComptime` and `makeVMGrammar` decode pools and grammars into static `.rodata` at `comptime`. In TypeScript, `oncePool` and `defineVMGrammar` decode pools and grammars lazily while keeping every group tree-shakeable.

## Frontend Declarative DSL and Lowering

Grammar authors write declarative specs in `syntax/langs/<lang>.ts` using `defineLang` without managing trigger byte masks, character-class bitfields, integer table indices, raw mode strings, or manual mark slots. For example, here is a shortened excerpt of `syntax/langs/json.ts`:

```ts
import {
  blockComment, cs, defineLang, esc, ident, identRule,
  lineComment, lit, number, string, words,
} from "../dsl/index.ts";

const jsonConsts = words({ const: "true false null Infinity NaN" });

export default defineLang(
  { name: "json", aliases: ["jsonc", "json5", "jsonl"], group: "data" },
  (g) => {
    const val = g.mode("val");
    const objKey = g.mode("objKey");
    const objVal = g.mode("objVal");

    val.skipSpaces().rules(
      lineComment("//"),
      blockComment("/*", "*/"),
      string('"', { escape: esc.backslash("hex2", "u4") }),
      number(),
      lit("{", "punct", { trans: g.push(objKey) }),
      lit("[", "punct", { trans: g.push(val) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      identRule({ cont: cs.hyphenIdent, table: jsonConsts }).onFallback(":", "prop"),
    );

    objKey.skipSpaces().rules(
      string('"', { escape: esc.backslash("hex2", "u4"), emit: "prop", trans: g.to(objVal) }),
      lit(["}", "]"], "punct", { trans: g.pop(val) }),
      ident({ cont: cs.hyphenIdent, fallback: "prop", trans: g.to(objVal) }),
    );
  },
);
```

Key DSL primitives:

- **`CharSet` (`cs`)**: Immutable 256-byte set algebra (`cs.identStart`, `cs.identCont`, `cs.hyphenIdent`, `cs.of(...)`, `cs.not(...)`, `.union()`, `.exclude()`, `.invert()`) compiled to canonical sorted inclusive byte-range masks (`RangeMask`).
- **`WordTable` (`words`)**: Named keyword/type/constant tables passed by reference to `ident()`, `.classify()`, and `p.classifySpan()`, collected and deduplicated during lowering.
- **Tree-Structured `Pattern` (`p`)**: Fluent semantic decorators (`.emit()`, `.classify()`, `.embed()`, `.embedMode()`, `.embedLookup()`) and structural combinators (`p.delimited`, `p.fenced`, `p.inlineDelim`, `p.heredoc`, `p.balanced`, `p.until`, `p.indentBlock`). Lowering allocates internal mark slots automatically.
- **Typed `ModeRef` Handles**: `g.mode("name")`, `g.expect("name", ...)`, `g.expectIdent("name", ...)`, `g.delimPair(...)`, `g.interpString(...)`, `g.afterDot(...)` validate every transition target at compile time.
- **Automatic FIRST-Byte Inference (`tools/compiler/lower/first.ts`)**: Statically computes the trigger mask (`firstMask`) for every `rule(pattern)` and the 1-byte `guardMask` for every `Word` lookahead check, including sound narrowing through `p.look()` and single-byte `p.notLook()`.

## V2 Bytecode Wire Format

Languages are partitioned into 11 feature-group pools (9 `lang-*` groups plus standalone pools for cross-group `regex` and `json`). Each `Pool` stores deduplicated `strings` (`<= 254`, `u8` indexed), `masks` (`<= 254`, `u8` indexed, compiled once per pool into `[4]u64` bitmasks in Go/Rust/Zig and `Uint8Array(256)` in TS), and `patCode`.

The wire format is declarative: it encodes flat rules and per-mode rule-ID lists directly, leaving dispatch-table construction to each runtime. Bytecode blobs are emitted as compact byte strings (`b"..."` in Rust, Go/Zig string literals, Base64 in TS). Each language's `code` buffer has three parts:

1. **Header**: `[numRules, numModes]` (`numRules <= 255`, `numModes <= 128`).
2. **Flat rules (`0..numRules - 1`)**: `[op, hdr, prevMaskIdx?, trans?, ...payload]`.
3. **Modes (`0..numModes - 1`)**: `[mflags, defaultKind?, newlineTr?, defaultTr?, numModeRules, ruleId0, ...]`. Mode `0` is the default start mode; derived languages (`baseLang`) share a base spec with an alternate `startMode`.

### 6 Core Rule Opcodes (`VMOp`)

Every rule header supports `AtLineStart`, a unified `PrevMask` (with optional `PrevInvert`), and an optional mode transition (`Trans`).

| Op | Purpose | Wire payload and notes |
| --- | --- | --- |
| `Lit` (`0`) | Fixed literal match | `emit`, `flags` (`CaseInsensitive`, `RequireSpaceAfter`, `HasNextMask`, `InlineBytes`), `cnt`, literal entries, `nextMask?`. When `InlineBytes` is set (all single ASCII bytes), entries are raw byte values sliced directly from `code` instead of string-pool indices. |
| `Word` (`1`) | Identifier, key, or bareword scan | `flags`, `startMask`, `contMask`, `tableIdx`, optional `fallback`, `wordTrans` (bloom-filtered by `(first, last, len)` tag), `kindTrans`, and up to 3 `checks` (`BeforeTable`, `OnTableHit`, `OnFallback`, optional `consume`/`noSpace`) with auto-inferred 1-byte guard masks. |
| `Number` (`2`) | Standard numeric literal scan | `flags` (`DotLeading`, `HasSuffix`), optional `(suffixGuardMask, suffixPatOff)`. |
| `Quoted` (`3`) | Delimited strings and chars | `quoteByte`, `emit`, `flags` (2-bit escape mode `0=None`, `1=BackslashSkip`, `2=Backslash`, `3=Doubled`; `Multiline`, `Triple`, `HasPrefix`, `PrefixFold`, `HasEscFlags`), optional `prefixStrIdx`, optional `escFlags`. |
| `Comment` (`4`) | Line and block comments | `flags` (`Block`, `Nested`), `(open, close)` or `(cnt, lits...)`. |
| `Pat` (`5`) | Language-agnostic PEG pattern | `firstMask`, `patOff` (`u16le` into `Pool.patCode`). |

### Compact 28-Opcode Pattern Micro-VM (`PatOp`)

Structured constructs (fenced code blocks, inline code spans, HTML `<script>`/`<style>` embeds, brace expressions, Dockerfile line continuations, HTTP payload sniffing, inline `/regex/flags`, Lua/Rust/C++ dynamic delimiters, heredocs, YAML/RST/Sass indented blocks, and JS/TS arrow/generic lookahead) compile into position-independent `patCode` using 28 micro-opcodes:

- **Matching**: `Ret` (`0`), `Byte` (`1`, inline ASCII 1-byte literal), `Lit` (`2`), `LitFold` (`3`), `Class` (`4`), `Span0` (`5`, `min=0` unbounded), `Span1` (`6`, `min=1` unbounded), `SpanRange` (`7`, bounded `min`/`max`), `AnyUtf8` (`8`), `Assert` (`9`: `0=atLimit`, `1=atEol`, `2=atByte0`, `3=spaceOrEof`), `StdNum` (`26`), `ScanEscape` (`27`).
- **Control flow**: `Choice8`/`Choice16` (`10`/`11`) and `Commit8`/`Commit16` (`12`/`13`) using signed relative offsets from `pc_after_op`; inline `Look` (`14`: `hdr(neg | is16)`, `len`, followed immediately by `subpat..., Ret`, eliminating a separate `Jump` opcode).
- **Marks, emission, and embeds**: `Mark` (`15`), `EmitCur` (`16`, emits `marks[slotA]..cur` with `trimRight` packed in bit 7 of `kind`), `EmitSpan` (`17`, emits `marks[slotA]..marks[slotB]`), `EmitTable` (`18`), `Embed` (`19`: target modes `0=direct`, `1=lookup`, `2=captureSlice`, `3=selfMode`, plus compiler-set `Tracked` bit and 5-bit `closeKind`).
- **Structured scanners and bounds**: `Balanced` (`20`), `Until` (`21`), `ScanDelimClose` (`22`, multiline or single-line dynamic delimiters), `ScanLineClose` (`23`, unified heredoc and fence-repeat closer via `FenceRepeat` flag + `maxLead`), `ScanIndentBlock` (`24`), `SetLimit` (`25`, O(1) byte bound snapped back to a UTF-8 character boundary).

`runPat` uses fixed `[16]` `u32` mark slots, compact `u32` backtrack frames, and deferred action buffers (stably sorted by span start on `Ret`) with zero heap allocations. Rust and Zig specialize `runPat` via a compile-time `EMIT: bool` flag so lookaheads, word checks, number suffixes, and `Balanced` skips strip action buffering and embed logic, and outline cold scanner ops so the hot interpreter loop stays small in L1i. Single-op inline `Look` bodies (`Class`/`Byte` + `Ret`) and `Choice` followed by `Byte`/`Lit` short-circuit without recursion or backtrack frame pushes.

### Mode Stack Transitions (`VMTransOp`)

Every rule, `wordTrans`, `kindTrans`, mode `newlineTrans`, and mode `defaultTrans` encodes one of 7 transitions:

- `Stay` (`0`): keep current mode and stack.
- `Set` (`1`, `mode`): replace active mode without changing stack depth.
- `Push` (`2`, `mode`) / wire `PushRet` (`6`, `mode`, `retMode`): push current mode (or an explicit return mode) and enter `mode`.
- `Pop` (`3`, `fallback`): pop stacked mode, falling back to `fallback` if empty.
- `Reset` (`4`, `mode`): clear the stack and jump to `mode`.
- `PopReconsume` (`5`): pop stacked mode without advancing `i` so the current byte is re-evaluated in the restored mode.
- `SetReconsume` (`7`, `mode`): switch to `mode` without advancing `i` so the current byte is re-evaluated in `mode`.

## Local Runtime Dispatch Builder and Hot Paths

At grammar initialization time (or `comptime` in Zig), each runtime decodes the flat rules into 6 typed pools (`lits`, `words`, `nums`, `quoted`, `comments`, `pats`), stores `WordRule` checks in a flat `wordChecks` pool, and builds each mode's dispatch table locally by bit-iterating rule trigger masks (`trailing_zeros` / `@ctz`). Zig compacts `CompiledMode.action` to 129 bytes (mapping `0x80..0xff` to slot 128, statically verified at comptime).

The local dispatch table uses 11 action classes:

1. **`SkipWS` (`0`) / `SkipWSNL` (`1`)**: Skip horizontal whitespace (and `\n` when the mode has no newline transition) with fast space-run scanning.
2. **`DefaultRun` (`2`) / `Newline` (`3`)**: Consume unmatched runs as `defaultKind` or apply newline transitions. Modes whose `DefaultRun` set has `<= 3` stop bytes (such as HTML text, template strings, block comments, and Markdown) store those stop bytes directly and jump via SWAR/SIMD `findByte1/2/3`.
3. **`PopReconsume` (`4`)**: Pop or switch one-shot lookahead modes (`afterDot`, `typeExpect`, `ppInclude`, `lineStart`) on mismatch without consuming the byte.
4. **`Ident` (`5`)**: Unified fast-ident path on `m.fastIdentIdx`. During init, each `WordRule` precomputes phase presence bits and combined guard masks (`checkAdjMask` / `checkWsMask`) so one bit-test skips `matchWordChecks` on common terminators (` `, `;`, `,`, `)`, `.`, `\n`), and a single horizontal-whitespace scan is shared between `checks` and `CallParen`.
5. **`EmitSingleBase` (`6..22`, 17 kinds) and `EmitTransBase` (`23..38`, 16 slots)**: Unconditional single-byte token coalescing and single-byte literals with mode transitions.
6. **`GuardBase` (`39..54`, 16 slots)**: Unified guard slot into `guardPool`, handling second-byte literal guards (`.`, `/`, `=`, `+`, `<`), prefixed-string ident guards (Rust `b`/`c`/`r`, Python `f`/`r`/`b`/`u`, C++ `R`), and `atLineStart`-only prefix guards before `Ident` (so Python hits `Ident` on non-line-start identifiers). Falls back to `Chain` if a mode exceeds 16 guards.
7. **`DirectBase` (`55..223`) and `ChainBase` (`224..255`)**: Direct single-rule dispatch or deduplicated candidate chain evaluated via `execRule`.

### Core Primitives (`cursor`, `WordTable`, and `Emitter`)

- **SWAR / SIMD byte scanning (`cursor`)**: Portable safe 64-bit SWAR `findByte2`/`findByte3` in Rust and Go, `@Vector(16, u8)` SIMD in Zig, and native `indexOf` fast paths in TypeScript accelerate quoted strings (`quoted.*`) and `DefaultRun` stop-byte skips.
- **`WordTable`**: Open-addressed power-of-two hash table using a 32-bit `tag = c0 | (cm << 8) | (cl << 16) | (n << 24)` (`0` = empty) plus a 128-entry ASCII length bitmask (`len_mask[128]`) for fast rejection before hashing. Words up to 3 bytes resolve directly from the tag without touching the string blob, and lookups operate directly on byte slices (or `(src, start, end)` spans in TypeScript) with zero allocations.
- **`Emitter`**: Buffers up to 256 tokens before flushing to the sink, coalescing adjacent same-kind tokens and filling gaps with `defaultKind`. Public `emit` preserves overlap clipping and bounds clamping for custom grammars, while an internal `emit_vm` fast path omits redundant overlap checks for non-overlapping VM spans.

## Incremental Checkpoints and Embedded Resumption

Incremental scanning (`scan_from` / `ScanFrom` / `scanFrom`) hooks directly into the VM loop and `Emitter`:

- **Zero-overhead default path**: Rust and Zig specialize `scan_vm_range` on a compile-time `HAS_CP: bool` parameter so checkpoint logic is dead-code-eliminated for `tokenize` and `each_token`; Go and TypeScript gate checkpoint emission behind `hasCP && lineStart`.
- **Flush-before-checkpoint**: when checkpointing is active, `SkipWSNL` and `DefaultRun` stop at `'\n'`, and `scan_vm_range` emits a checkpoint at the start of the next line (`i > 0 && src[i - 1] == '\n' && line_start`, deduplicated across `Reconsume` transitions). `emitCheckpoint` flushes all buffered tokens up to `absPos` before invoking the user callback so returning `false` never drops or overshoots tokens.
- **Resumed boundary semantics**: resuming at `base_offset > 0` (or inside an embedded block) sets `Emitter.resumed = true`. At `pos == 0` of a resumed slice, `checkRuleHdr` evaluates `PrevMask` against a virtual `'\n'` and `PatOp::Assert(2)` (`atStart`) evaluates to `false`, matching full-document scanning.
- **Tier 2 embedded frames (`EMBED_TRACKED`)**: at compile time, `tools/compiler/bytecode/pat.ts` sets `PatEmbedFlag.Tracked` (and closing-line `closeKind`) on `PatOp::Embed` **only** when the embed pairs with `Until(!consumeClose)` or `ScanLineClose` in unconditional tail position (so multi-step patterns like SVG `<![CDATA[` or Astro/Markdown frontmatter stay untracked). When `HAS_CP` is active, `Until` or `ScanLineClose` records `last_close` (`Until` or `LineDelim`) and `PatOp::Ret` pushes the outer `(mode, stack)`, close condition, and embed target onto the active frame stack while invoking a shared `dispatchEmbed` helper. Untracked inline embeds increment a suppression counter so mid-construct checkpoints are never emitted. On resume, `resumeEmbedded` locates the active frame's close boundary in `tail`, recursively resumes the child scanner on `[0..bodyEnd)` via the same `dispatchEmbed` helper, emits any closing delimiter `[bodyEnd..closeEnd)`, and continues scanning the outer language from `closeEnd`.
- **Compact representation and safety**: root-level checkpoints at `startMode` with an empty stack and no active embed frames normalize to the initial sentinel (`Checkpoint::initial()` / `Checkpoint{}` / `Checkpoint.INITIAL` / `.initial`). Rust stores up to 6 stack bytes inline (16 bytes total, boxing `CheckpointExtra` only for deep stacks or embeds); Go stores up to 6 stack bytes inline with an unexported `extra` string so native `==` works everywhere; TypeScript caches a canonical equality key on immutable `Checkpoint` instances; Zig uses a fixed-capacity zero-allocator value struct. Resuming validates mode, string, and embed indices against the active `CompiledVM` so a checkpoint from another grammar cannot index out of bounds.

## Unified Language Detection

`tools/compiler/detect.ts` loads `tools/detect/model.json` (trained offline via `tools/detect/`, `41kb` tier: `56.1 KB` static `.rodata` in native targets, `47.0 KB` gzipped in JS; `96.7%` highlight-equivalence / `88.6%` exact accuracy on repo-disjoint tests) along with shebang and unambiguous header fast paths across all built-in languages. `tools/compiler/` hashes feature keys with FNV-1a (`u32`, verified collision-free at compile time), sorts them ascending, and emits static `u32`/`u16`/`u8` + packed `int8` tables (`detect_gen.go`, `rust/src/generated/detect.rs`, Base64-encoded `js/src/generated/detect.ts`, and `zig/src/generated/detect.zig`). All four runtimes share the same single-pass `<= 4 KB` scanner and pure-integer L2 scoring formula (`Detect` and `DetectIn`) with zero heap allocations in Go, Rust, and Zig.
