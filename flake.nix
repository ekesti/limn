{
  description = "Tiny, fast, zero-dependency, synchronous syntax highlighter";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShellNoCC {
            packages = with pkgs; [
              bun
              cargo
              clippy
              delve
              go
              gofumpt
              golangci-lint
              gopls
              gotools
              just
              nixfmt-tree
              rustc
              rustfmt
              tombi
            ];

            CGO_ENABLED = "0";
            GOTOOLCHAIN = "auto";
          };
        }
      );

      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt-tree);
    };
}
