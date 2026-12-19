{
  pkgs,
  lib,
  config,
  inputs,
  ...
}:

{

  packages = [
    pkgs.git
    pkgs.github-cli
  ];

  languages.rust = {
    enable = true;
    # Keep in step with RUST_TOOLCHAIN in .github/workflows/rust.yml.
    channel = "stable";
    version = "1.100.1";
    components = [ "rustc" "cargo" "clippy" "rustfmt" "rust-analyzer" "rust-src" ];
  };

}
