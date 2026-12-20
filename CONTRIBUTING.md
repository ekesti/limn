# Contributing

`limn` generates all language tables, themes, and detection weights from one source of truth under [`syntax/`](syntax), [`themes/`](themes), and [`tools/detect/model.json`](tools/detect/model.json). Never edit `*_gen.go` or `generated/*` files by hand.

AI tools and coding agents are welcome; see [`AI_POLICY.md`](AI_POLICY.md) for expectations on concise writing, root-cause fixes, and verification.

## Development Workflow

All toolchains (Go, Rust nightly, Bun, Zig, `just`, `gofumpt`, `golangci-lint`, `tombi`) are pinned in [`devenv.nix`](devenv.nix). Common commands:

```sh
just gen          # regenerate grammars, themes, and detect tables for all 4 runtimes
just snap-update  # regenerate token snapshots in fixtures/snapshots/
just verify       # run cross-runtime parity (JS, Go, Rust, Zig) on snapshots, detect, and render
just test         # run compiler, Go, Rust, JS, Zig, and parity tests
just lint         # typecheck, vet, clippy (including all lang-* features), and fmt checks
just check        # full CI check (gen-check, snap-check, lint, test)
just web          # launch local interactive playground
```

## Adding a Language

1. **Write the grammar spec**: add `syntax/langs/<lang>.ts` exporting a default `SyntaxLang` built with `defineLang` or a family helper from `syntax/dsl/` (see [`docs/content/en/reference/vm.md`](docs/content/en/reference/vm.md) for DSL primitives and VM architecture). Files under `syntax/langs/` are auto-discovered.
2. **Train language detection**: pull the pinned raw corpus snapshot once, then add corpus entries and retrain `tools/detect/model.json` via `tools/detect`:
   ```sh
   uv run --project tools/detect limn-detect pull-corpus
   uv run --project tools/detect limn-detect add-lang <lang> --hf-stack <dataset>
   ```
   See [`tools/detect/README.md`](tools/detect/README.md) for custom repo sources and batch additions.
3. **Regenerate targets**: run `just gen` to emit bytecode tables, registries, Cargo/TS exports, CLI extensions, and detection tables across Go, Rust, JS/TS, and Zig.
4. **Add golden fixtures**: add representative source files under `fixtures/testdata/<lang>/`, run `just snap-update`, review the generated spans in `fixtures/snapshots/<lang>/*.snap`, and verify every runtime matches with `just verify`.
5. **Run full checks**: run `just check`.

## Adding a Theme

1. Add the palette definition to [`themes/index.ts`](themes/index.ts).
2. Run `just gen` to regenerate theme tables across Go, Rust, JS/TS, and Zig.
3. Update [`docs/content/en/reference/languages.md`](docs/content/en/reference/languages.md) and run `just check`.

## Cross-Runtime Verification

[`tools/verify.ts`](tools/verify.ts) runs all 4 native runtimes (JS, Go, Rust, Zig) against the shared fixture corpus (`fixtures/testdata/`, `fixtures/snapshots/`, `fixtures/detect.json`, `fixtures/render.json`) and asserts byte-for-byte identical tokens, detection results, and HTML/ANSI output. Run a single target while iterating:

```sh
just verify js
just verify go rust
```

## Releasing

Core packages and framework integrations are versioned in lockstep and managed by [`tools/release.ts`](tools/release.ts):

```sh
just release-check            # verify all 7 manifests share the same version
just release 0.6.0            # bump manifests + bun.lock, run `just check`, commit, and tag v0.6.0
git push origin main v0.6.0   # triggers GitHub Actions release workflow
```

Pushing `vX.Y.Z` triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which verifies all targets, publishes workspace crates (`limn-hl`, `limn-ratatui`, `limn-pulldown-cmark`) to crates.io via OIDC, packs and publishes npm packages (`limn-hl`, `@limn-hl/rehype`, `@limn-hl/markdown-it`, `@limn-hl/marked`) via OIDC provenance, builds CLI and C99 shared library archives, creates the GitHub Release, and tags `integrations/go/goldmarklimn/vX.Y.Z`.
