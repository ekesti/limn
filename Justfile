set shell := ["bash", "-euo", "pipefail", "-c"]

# Regenerate theme and grammar files from syntax/, themes/, and tools/compiler/
gen:
    bun tools/compiler/index.ts

# Check generated files are up to date
gen-check:
    bun tools/compiler/index.ts --check

# Regenerate token snapshots in fixtures/snapshots/ from fixtures/testdata/
snap-update:
    bun tools/snap.ts

# Check token snapshots in fixtures/snapshots/ are up to date
snap-check:
    bun tools/snap.ts --check

# Format sources across all implementations
fmt:
    gofumpt -w *.go cmd internal lang render theme bench/corpus bench/go integrations/go/goldmarklimn
    cargo fmt
    zig fmt build.zig build.zig.zon zig
    tombi format --offline Cargo.toml rust/Cargo.toml integrations/rust/*/Cargo.toml rust-toolchain.toml
    treefmt --no-cache devenv.nix

# Run a command inside integrations/go/goldmarklimn linked against the local root module
_go-int cmd:
    tmpwork="$(mktemp -d)"; trap 'rm -rf "$tmpwork"' EXIT; \
      export GOWORK="$tmpwork/go.work"; \
      go work init "$PWD/integrations/go/goldmarklimn" && \
      go work edit -replace "github.com/ekesti/limn=$PWD" && \
      (cd integrations/go/goldmarklimn && {{cmd}})

# Run linters and format checks across all implementations
lint:
    tsc --noEmit
    tsc -p web/tsconfig.json --noEmit
    bun run build
    bun run typecheck
    bun web/serve.ts --build
    go vet ./...
    golangci-lint run ./...
    just _go-int "go vet ./... && golangci-lint run ./..."
    cargo fmt --check
    cargo clippy --workspace --all-targets -- -D warnings
    cargo clippy -p limn-hl --all-targets --all-features -- -D warnings
    cargo clippy -p limn-hl --no-default-features -- -D warnings
    for feat in $(sed -n 's/^\(lang-[a-z0-9-]*\)[[:space:]]*=.*/\1/p' rust/Cargo.toml); do \
      cargo clippy -p limn-hl --no-default-features --features "$feat" -- -D warnings; \
    done
    zig fmt --check build.zig build.zig.zon zig
    zig build

# Run Go unit, fixture, and integration tests
test-go:
    go test -count=1 ./...
    just _go-int "go test -count=1 ./..."

# Run Rust tests across workspace, all features, and minimal features
test-rust:
    cargo test --workspace
    cargo test -p limn-hl --all-features
    cargo test -p limn-hl --no-default-features
    cargo check --workspace --no-default-features

# Run compiler unit tests
test-compiler:
    bun test tools/

# Run JavaScript / TypeScript core and integration tests
test-js:
    bun run test

# Run Zig and C99 ABI tests
test-zig:
    zig build test

# Verify shared token snapshots, detect, and render fixtures across all targets
verify *targets="":
    bun tools/verify.ts {{targets}}

# Run tests across all implementations
test: test-compiler test-go test-rust test-js test-zig verify

# Run throughput benchmarks across all implementations
bench:
    go test -bench=. -benchmem -benchtime=300ms ./lang ./render .
    cargo run --release -p limn-hl --example bench
    bun run --cwd js bench
    zig build -Doptimize=ReleaseFast bench

# Run cross-target and ecosystem comparison benchmarks on bench/corpus/
bench-compare:
    cd bench/go && go run .
    cargo run --release --manifest-path bench/rust/Cargo.toml
    bun run --cwd js build
    node bench/js/bench.mjs
    zig run -O ReleaseFast --dep limn -Mroot=bench/zig/main.zig -Mlimn=zig/src/root.zig

# Run full repository verification
check: gen-check snap-check lint test

# Start the interactive browser playground locally
web:
    bun web/serve.ts

# Build static playground assets into web/dist/
web-build:
    bun web/serve.ts --build

# Verify manifest versions match (and optionally match a tag or version)
release-check version="":
    bun tools/release.ts check "{{version}}"

# Update version across Rust, JS/TS, Go integration, and Zig manifests
bump version:
    bun tools/release.ts bump "{{version}}"

# Bump versions, run full checks, and create local release commit and tag (does not push)
release version:
    bun tools/release.ts release "{{version}}"
