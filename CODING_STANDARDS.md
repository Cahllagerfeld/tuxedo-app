# Coding Standards

Principles the Rust code follows. When the code and this file disagree, fix one of them in the same change.

## Scope

- Build the narrowest version of what the spec asks for. Delete what v1 does not use; git history keeps it.
- Name things with the [GLOSSARY.md](GLOSSARY.md) terms, in code and comments.

## Crate boundaries

- `tuxedo-core` has no UI dependency. It owns todo.txt parsing, the single-file session, every write, Undo, and the Query. Test it directly.
- `tuxedo-app` owns rendering and platform integration (file picker, file watching, menus, Recent files storage). It uses only `tuxedo-core`'s public API.

## Commands and I/O

- No I/O on the UI thread. A command is prepared on the UI thread without I/O (checks input, captures what it expects), executed in the background (owns what it needs, `Send`), and its result accepted on the UI thread.
- A write rereads the Todo file and refuses with a Conflict when what it depends on changed. Never retarget a command or overwrite an External change.
- A failed read or write leaves confirmed state unchanged, except that a Todo file observed as gone or unreadable is cleared along with Undo, and a write that cannot be confirmed after the rename, or that landed after the session moved on (`StaleWrite`), triggers a reread, never a retry.

## Files

- Write only through the atomic replace: adjacent temporary file, sync, rename, directory sync.
- Preserve what the person wrote: change only the targeted lines; untouched lines, line endings, the BOM and unknown Metadata keep their bytes, and the final-newline state is kept unless the last line itself is removed.

## Errors

- Core errors use `thiserror`, with messages a person can read; the app shows them as they are. No `anyhow`, no panics on I/O.
- `expect` only on invariants, with the reason as its message.

## UI

- Use gpui-kit components and their defaults unless the spec needs otherwise.
- No Mac-only visual dependencies; Windows and Linux must stay possible.

## Documentation

- Every module starts with a `//!` comment saying what it owns. Doc comments on public items state behavior and guarantees (what is refused, what stays unchanged), not implementation steps.

## Tests

- Few, meaningful tests: core workflows, non-trivial logic, data-loss risks. See [AGENTS.md](AGENTS.md#testing).
- Core tests run against real temporary files (`tempfile`). GPUI test contexts only for what the core cannot show, such as async ordering and interaction rules.
