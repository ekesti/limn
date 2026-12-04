{ pkgs, ... }:

{
  # Keep Go explicit instead of languages.go (which forces GOTOOLCHAIN=local)
  # so go.mod's go/toolchain directives work as expected.
  env = {
    CGO_ENABLED = "0";
    GOTOOLCHAIN = "auto";
  };

  languages = {
    javascript = {
      enable = true;
      bun.enable = true;
      lsp.enable = false;
    };

    nix = {
      enable = true;
      lsp.enable = true;
    };

    rust = {
      enable = true;
      toolchainFile = ./rust-toolchain.toml;
    };
  };

  packages = with pkgs; [
    delve
    go
    gofumpt
    golangci-lint
    gopls
    gotools
    just
    nixfmt-tree
    tombi
    typescript
    vscode-langservers-extracted
    yaml-language-server
    zig
    zls
  ];
}
