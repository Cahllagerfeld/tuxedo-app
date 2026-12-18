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

  languages.javascript = {
    enable = true;
     package = pkgs.nodejs-slim_24;
    npm = {
      enable = true;
    };
    pnpm = {
      enable = true;
    };
  };

  languages.typescript = {
    enable = true;
  };

  languages.rust = {
    enable = true;
    # Keep in step with RUST_TOOLCHAIN in .github/workflows/rust.yml.
    channel = "stable";
    version = "1.100.1";
    components = [ "rustc" "cargo" "clippy" "rustfmt" "rust-analyzer" "rust-src" ];
  };

}
