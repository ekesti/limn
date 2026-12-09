# tools/detect

Offline language-detection training toolchain for `limn` (generates [`model.json`](model.json)).

This is not a general-purpose exact language classifier. It is optimized for syntax highlighting: picking a language whose `limn` tokenizer produces accurate highlight tokens, even when short or ambiguous snippets could belong to a syntax-similar language (such as `c`/`cpp` or `js`/`ts`). It trains a sparse `int8` linear model against `limn`'s own highlighter output via the Go `scorer`, then `tools/compiler/` emits static tables for Go, Rust, TypeScript, and Zig.

## Results

Evaluated on a strictly repo-disjoint held-out test set (34,384 samples across 118 languages including `plain`, sliced into `full <= 4 KB`, `med 10-32L`, and `short 1-8L`; 339,222 samples total):

- **`detect_41kb` (shipped, auto-scaled for 118 languages)**: 82.3 KB native `.rodata` (93.7 KB JS minified / 62.5 KB gz), **87.9% exact**, **86.1% macro-F1**, **96.8% highlight-equiv** (`full` 93.7% / 98.2%, `med` 90.3% / 97.4%, `short` 71.7% / 92.7%, `plain` 98.1%).
- **Parity**: 100% bit-exact across Python, Go, Rust, TypeScript, and Zig (23,003 / 23,003 on `val`), **0 B/op, 0 allocs/op** in Go.

## Usage

Run commands from the repository root with `uv run --project tools/detect limn-detect ...`:

```bash
# First time: download and verify the pinned raw corpus snapshot (~67 MB) into tools/detect/data/raw/
uv run --project tools/detect limn-detect pull-corpus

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
uv run --project tools/detect limn-detect train --tiers 41kb --apply

# Evaluate, verify Go parity, or classify files directly
uv run --project tools/detect limn-detect eval --split test
uv run --project tools/detect limn-detect verify --bench
uv run --project tools/detect limn-detect predict detect.go rust/src/detect.rs

# Maintainers: publish a new corpus snapshot after adding/updating languages
uv run --project tools/detect limn-detect publish-corpus --dry-run
uv run --project tools/detect limn-detect publish-corpus            # auto-increments detect-corpus-vN, creates GitHub Release (--latest=false), and pins URL/SHA-256 in configs/languages.json
```

## Layout

- `configs/languages.json`: Pinned corpus snapshot URL/SHA-256, canonical language list, corpus sources, and 3-tier popularity priors (`core` / `niche` / default `standard`).
- `scorer/`: Parallel Go highlight-equivalence scorer against `limn`'s own `lang.All()` tokenizer.
- `src/limn_detect/`: Data collection, corpus snapshot pull/pack/publish, repo-disjoint splitting, feature extraction, 4-stage L2 `int8` QAT training, evaluation, and verification CLI.
- `data/`, `artifacts/`, `.venv/`: Local untracked working directories (gitignored).
