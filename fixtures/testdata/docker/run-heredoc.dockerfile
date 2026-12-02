RUN --mount=type=cache,target=/cache <<EOF
echo "hello $USER"
cargo build --release
EOF
