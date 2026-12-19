# Tuxedo

Tuxedo is a native desktop app for [todo.txt](https://github.com/todotxt/todo.txt) files, written in Rust with a [GPUI](https://www.gpui.rs) interface. It organizes plain-text Todo files into saved Workspaces, filters them with text Queries and Saved views, and creates, edits, completes, reorders, and deletes Todo items directly in the file. macOS comes first.

The Todo file stays the source of truth: Tuxedo writes it atomically, refuses a write when what it depends on changed in the file, and reloads when another editor changes it. [examples/todo.txt](examples/todo.txt) is sample input covering the todo.txt syntax Tuxedo supports.

## Layout

- `crates/tuxedo-core`: the domain. todo.txt parsing, Queries, the Workspace catalogue and session, and every file write. No UI dependencies.
- `crates/tuxedo-app`: the GPUI desktop app (binary `tuxedo`).

Domain terms are defined in [GLOSSARY.md](GLOSSARY.md); architecture decisions live in [docs/adr/](docs/adr/).

## Prerequisites

[devenv](https://devenv.sh) provides the pinned Rust toolchain (`devenv.nix`). Run every command through `devenv shell --`, or enter the environment with `devenv shell` or direnv.

## Run

```sh
devenv shell -- cargo run -p tuxedo-app
```

The app keeps its Workspace catalogue and Saved views in `~/Library/Application Support/Tuxedo`. Set `TUXEDO_USER_DATA` to a temporary directory to keep development data separate.

## Test

```sh
devenv shell -- cargo fmt --all --check
devenv shell -- cargo clippy --workspace --all-targets --locked -- -D warnings
devenv shell -- cargo test --workspace --locked
```

CI runs the same checks on macOS ([.github/workflows/rust.yml](.github/workflows/rust.yml)).

To render one frame to a PNG without showing a window, build with the `screenshot` feature: `TUXEDO_SCREENSHOT=out.png devenv shell -- cargo run -p tuxedo-app --features screenshot`. `crates/tuxedo-app/src/screenshot.rs` lists the variables that drive it.
