set shell := ["bash", "-euo", "pipefail", "-c"]

# Regenerate Go and Rust theme files from spec/themes.json
gen:
    go run ./spec/gen

# Check generated files are up to date
gen-check:
    go run ./spec/gen -check

# Format Nix, Go, TOML, and Rust sources
fmt:
    gofumpt -w .
    cargo fmt --manifest-path rust/Cargo.toml
    tombi format --offline rust/Cargo.toml rust-toolchain.toml
    treefmt --no-cache

# Run linters and format checks for Go and Rust
lint:
    go vet ./...
    golangci-lint run ./...
    cargo fmt --manifest-path rust/Cargo.toml --check
    cargo clippy --manifest-path rust/Cargo.toml --all-targets --all-features -- -D warnings

# Run Go unit and fixture tests
test-go:
    go test -count=1 ./...

# Run Rust tests across all features and minimal features
test-rust:
    cargo test --manifest-path rust/Cargo.toml --all-features
    cargo test --manifest-path rust/Cargo.toml --no-default-features

# Run all Go and Rust tests
test: test-go test-rust

# Run throughput benchmarks for both Go and Rust
bench:
    go test -bench=. -benchmem -benchtime=300ms ./lang ./render .
    cargo run --release --manifest-path rust/Cargo.toml --example bench

# Run full repository verification
check: gen-check lint test
