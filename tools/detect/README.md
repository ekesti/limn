# tools/detect

Offline language-detection training toolchain for `limn` (generates [`model.json`](model.json)).

This is not a general-purpose exact language classifier. It is optimized for syntax highlighting: picking a language whose `limn` tokenizer produces accurate highlight tokens, even when short or ambiguous snippets could belong to a syntax-similar language (such as `c`/`cpp` or `js`/`ts`). It trains a sparse `int8` linear model against `limn`'s own highlighter output via the Go `scorer`, then `tools/compiler/` emits static tables for Go, Rust, TypeScript, and Zig.

## Results

Evaluated on a strictly repo-disjoint held-out test set (29,826 samples across 85 languages including `plain`, sliced into `full <= 4 KB`, `med 10-32L`, and `short 1-8L`; 282,386 samples total):

- **`detect_62kb` (shipped, auto-scaled for 85 languages)**: 89.2 KB binary (82.2 KB gz, 123 KB JS ESM), **89.8% exact**, **88.2% macro-F1**, **97.1% highlight-equiv** (`full` 95.6% / 98.7%, `med` 92.5% / 98.1%, `short` 73.5% / 92.6%, `plain` 98.6%).
- **Parity**: 100% bit-exact across Python, Go, Rust, TypeScript, and Zig (19,933 / 19,933 on `val`), **0 B/op, 0 allocs/op** in Go.

## Usage

Run commands from the repository root with `uv run --project tools/detect limn-detect ...`:

```bash
# Check language parity across limn grammars, configs/languages.json, and tools/detect/model.json
uv run --project tools/detect limn-detect check-langs

# Add a language end-to-end (collect -> split -> scorer -> train -> diff -> write model -> just gen -> parity)
uv run --project tools/detect limn-detect list-hf
uv run --project tools/detect limn-detect add-lang elixir --hf-stack elixir
uv run --project tools/detect limn-detect add-lang odin --repos odin-lang/Odin,karl-zylinski/odin-http --ext .odin

# Batch-add: use --collect-only for the first N-1 languages, then retrain once on the last
uv run --project tools/detect limn-detect add-lang ocaml --hf-stack ocaml --collect-only

# Retrain after editing existing grammars
uv run --project tools/detect limn-detect build
uv run --project tools/detect limn-detect train --tiers 62kb --apply

# Evaluate, verify Go parity, or classify files directly
uv run --project tools/detect limn-detect eval --split test
uv run --project tools/detect limn-detect verify --bench
uv run --project tools/detect limn-detect predict detect.go rust/src/detect.rs
```

## Layout

- `configs/languages.json`: Canonical language list and corpus sources.
- `scorer/`: Parallel Go highlight-equivalence scorer against `limn`'s own `lang.All()` tokenizer.
- `src/limn_detect/`: Data collection, repo-disjoint splitting, feature extraction, 4-stage L2 `int8` QAT training, evaluation, and verification CLI.
- `data/`, `artifacts/`, `.venv/`: Local untracked working directories (gitignored).
