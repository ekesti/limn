# AI Usage Policy

`limn` welcomes AI-assisted contributions. You are free to use LLMs and coding agents to write code, tests, documentation, issues, and pull requests.

Our standard is simple: **AI is a tool, not an excuse for low-signal writing or shallow fixes.** You do not need to hand-write or line-audit every generated line, but you are responsible for what you submit: understand the intent and design, verify behavior with tests and fixtures, and be able to answer review feedback directly.

## Issues, PRs, and Comments

Before posting AI-drafted text, cut filler and tighten it to plain, concrete language.

- **Issues**: provide the minimal input snippet, expected tokens or output, actual output, and target runtime. Skip long speculative analyses, padded background sections, and boilerplate checklists.
- **Pull requests**: state what changed and why it fixes the root cause. Remove ceremonial intros, self-praise ("significantly improves robustness"), emoji headers, and file-by-file narration of the diff.
- **Review threads**: reply directly and concisely. Do not paste raw agent monologues as review responses.

## Code Standards by Area

### Grammars (`syntax/`)

- **Fix the root cause, not a single snippet.** Ask your agent to verify that the change is not a narrow workaround (for example, bolting on a special-case `rule(p.seq(...))` override when a mode transition, `delimPair`, `WordTable`, or language-family template owns the construct).
- **Abstract recurring patterns into DSL helpers.** Reuse existing primitives (`cs.*`, `words(...)`, `p.*`, `g.mode`, `g.expectIdent`, `g.delimPair`, `g.interpString`, `syntax/dsl/families/`). When a fix or construct represents a pattern shared across multiple rules or languages, add a reusable helper in `syntax/dsl/` instead of duplicating boilerplate across language files.
- **Check snapshot diffs.** Run `just gen`, add focused cases under `fixtures/testdata/<lang>/`, run `just snap-update`, and check `fixtures/snapshots/<lang>/*.snap` to confirm the changed spans match the intended behavior without unrelated regressions.

### Compiler and Bytecode VM (`tools/compiler/`, `*/vm*`)

- **Keep VM primitives language-agnostic.** Do not add language-specific opcodes, flags, or special cases to the VM or `PatOp` instruction set. If a grammar needs a new capability, design an orthogonal primitive or check whether existing combinators already express it.
- **Maintain cross-runtime parity.** All target VM runtimes must stay structurally aligned and produce identical tokens across all fixtures (`just verify`).
- **Protect performance, size, and zero dependencies.** Core packages must remain zero-dependency. Preserve allocation-free scanning and table compactness; run `just bench` (or `just bench-compare`) when changing hot paths or bytecode encodings, and check bundle/binary size impact.
- **Never hand-edit generated files.** Edit `syntax/`, `themes/`, or `tools/compiler/` and regenerate with `just gen`.

### Offline Language Detection (`tools/detect/`, `detect.*`)

- Do not patch around classifier mistakes with ad-hoc keyword heuristics in runtime code when the offline linear model owns classification.
- Verify bit-exact parity across the trainer and all target runtimes (`just verify` and `uv run --project tools/detect limn-detect verify`) and preserve zero-allocation scoring in native runtimes.

### Framework Integrations (`integrations/`)

- Keep adapters thin and isolated under `integrations/` so core packages stay zero-dependency.
- Test against the real upstream framework rather than mocking it away.
- Keep JS adapters tree-shakeable (never pull in `all()` or `limn-hl/detect` unconditionally).

## Verification Before Submitting

- Run `just check` (or at minimum `just gen-check`, `just snap-check`, `just verify`, and the affected target's lint and test suites).
- Do not silence failures by weakening tests, deleting assertions, or adding lint suppressions (`#[allow(...)]`, `//nolint`, `as any`) to get an agent's patch to compile.

## Enforcement

Drive-by PRs or issues with noisy AI fluff, unverified workarounds, broken cross-runtime parity, or unexplained snapshot regressions may be closed without detailed review.
