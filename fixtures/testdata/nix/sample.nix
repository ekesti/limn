{ pkgs ? import <nixpkgs> {} }:
pkgs.mkDerivation { pname = "limn"; src = ./.; body = ''${pkgs.hello}''; }
