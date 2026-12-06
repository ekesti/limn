#!/usr/bin/env just --justfile
# Project automation recipes

set shell := ["bash", "-euo", "pipefail", "-c"]
set dotenv-load := true
set positional-arguments

import? 'local.just'
mod utils "scripts/utils.just"

alias b := build
alias t := test

export RUST_LOG := env_var_or_default("RUST_LOG", "info")
unexport DEBUG_TOKEN

version := `git describe --tags --always`
build-dir := justfile_directory() / "dist"
banner := """
    Building v{{version}}
    escaped: \n \t \u{2728}
"""
raw-note := '''
    literal \n backslashes stay untouched
'''

# Default recipe lists available commands
[private]
default:
    @just --list

# Compile the project for the chosen profile
[linux, macos]
[doc("Build binary artifacts")]
build profile="debug" $TARGET="x86_64" *args: clean (check profile) && report
    @echo "Building {{ profile }} for $TARGET ({{ arch() }})"
    @-mkdir -p '{{ build-dir }}'
    echo "Literal braces: {{{{ not interpolated }}}}"
    cargo build {{ if profile == "release" { "--release" } else { "" } }} \
        --target "${TARGET}" {{ args }}

[confirm("Really delete all build artifacts?")]
@clean:
    rm -rf {{ build-dir }}

test +filters="":
    #!/usr/bin/env bash
    set -euo pipefail
    for f in {{ filters }}; do
        echo "Running test: $f"
    done

report:
    @echo 'Done: {{ version }}'

# Multiline single/double strings and escaped quotes in recipe body
multi-dbl := "first line
# not a comment inside string
last line"
multi-sgl := 'single line one
single line two'

escaped-recipe:
    echo \"quoted word without closing quote
next-recipe:
    @echo "recovered cleanly"
