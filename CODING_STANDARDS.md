# Coding Standards

Conventions the Rust code follows today. When the code and this file disagree, fix one of them in the same change.

## Crate boundaries

- `tuxedo-core` has no UI or GPUI dependency. It owns todo.txt parsing, Queries, the Workspace catalogue and session, Saved views, and every file write. Test it directly.
- `tuxedo-app` owns rendering (gpui-kit/GPUI), the theme, and platform integration (data folder, file picker, file watching, appearance). It reaches `tuxedo-core` only through the re-exports in `crates/tuxedo-core/src/lib.rs`; core modules stay private.
- Name things with the [GLOSSARY.md](GLOSSARY.md) terms (Workspace, Todo file, Todo item, Active workspace, Query, Saved view, …), in code and in comments.

## Commands and state

- Every read or write runs in three steps: a foreground `prepare` that checks input and captures expectations without I/O, a background `execute`/`load` that owns everything it needs (`Send`, no session access), and a foreground `accept` that installs the result. See `session.rs`, `todo_write.rs`, `workspace_write.rs`.
- Commands capture what they expect in their prepare step and refuse when it no longer holds. A write rereads the file and refuses with a Conflict when what it depends on changed. Never retarget a command.
- The app runs every write through the one `CommandQueue` (`crates/tuxedo-app/src/command_queue.rs`): one command at a time, and a running write task is never dropped, so each admitted command commits or fails visibly. Todo-file observation rereads only when the queue is idle.
- Failed loads and writes leave confirmed state unchanged, except that a file observed as gone or unreadable is deselected. A write that cannot be confirmed on disk (`CoreError::WriteUnconfirmed`) triggers an authoritative reread, never an automatic retry.

## Files

- Write only through `atomic_file::atomic_replace`: adjacent temporary file, sync, rename, then sync the directory.
- Preserve what the person wrote: edits target physical lines and keep line endings, blank and skipped lines, and unknown metadata.
- Workspace commands write only the catalogue; they never create, truncate, or delete a Todo file. A catalogue that cannot be read is reported and left untouched.

## Errors

- Core errors are `CoreError` (`thiserror`), with messages a person can read. The app shows them as notices via `to_string()`; it does not use `anyhow` or panic on I/O.
- `expect` only on invariants, with the reason as its message.

## Documentation

- Every module starts with a `//!` comment saying what it owns. Doc comments on public items state behavior and guarantees (what is refused, what stays unchanged), not implementation steps.
- Comment a non-obvious dependency or constant at its declaration (see the `Cargo.toml` files).

## Tests

- Core tests live in `crates/tuxedo-core/src/tests/`, one module per topic, and run against real temporary files (`tempfile`). App tests are `#[cfg(test)] mod tests` next to the code; use `#[gpui_kit::test]` only for what the core cannot show, such as async ordering and interaction rules.
- The `fault-injection` feature injects I/O failures in tests; it is compiled only with debug assertions.
