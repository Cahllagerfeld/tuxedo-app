# Tuxedo

A native desktop app for one [todo.txt](https://github.com/todotxt/todo.txt) file at a time, written in Rust with [GPUI](https://www.gpui.rs). macOS comes first.

- Open a Todo file (File > Open…, File > Open Recent); the last one reopens on startup.
- Add a line with Quick add, edit a Todo item's raw line in place, complete or reopen it, delete it, undo the last change.
- Filter with a text Query: `+project @context pri:A due:today is:open words`.
- The file stays plain todo.txt and the source of truth: writes are atomic, keep every byte they don't change, and refuse with a Conflict instead of overwriting an external change.

[examples/todo.txt](examples/todo.txt) covers every todo.txt case Tuxedo supports. Terms: [GLOSSARY.md](GLOSSARY.md). Decisions: [docs/adr/](docs/adr/).

## Layout

- `crates/tuxedo-core`: the todo.txt engine. Parsing, the single-file session and its writes, Undo, the Query. No UI dependencies.
- `crates/tuxedo-app`: the GPUI desktop app, built from scratch on the core (it may not exist yet).

## Prerequisites

[devenv](https://devenv.sh) provides the pinned Rust toolchain (`devenv.nix`). Run commands through `devenv shell --`, or enter the environment with `devenv shell` or direnv.

## Run

```sh
devenv shell -- cargo run -p tuxedo-app
```

## Test

```sh
devenv shell -- cargo fmt --all --check
devenv shell -- cargo clippy --workspace --all-targets --locked -- -D warnings
devenv shell -- cargo test --workspace --locked
```

CI runs the same checks on macOS ([.github/workflows/rust.yml](.github/workflows/rust.yml)).
