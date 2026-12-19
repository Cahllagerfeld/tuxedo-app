# Build Tuxedo as a native Rust/GPUI app

Tuxedo is a native Rust application whose UI is rendered with gpui-kit on GPUI. A natively rendered binary stays small (about 20 MB in release) and starts fast. macOS comes first. The specification is [issue #251](https://github.com/Cahllagerfeld/tuxedo-app/issues/251).

## Data

Todo files are the source of truth for task data and are read again whenever their Workspace opens. The app keeps only metadata in its own data folder (`~/Library/Application Support/Tuxedo` on macOS): a versioned JSON Workspace catalogue and the Saved views. The app manages these files; they are not meant for manual editing. Every write replaces its file atomically. A catalogue that cannot be read is preserved and reported, never replaced.

## Architecture

The domain crate `tuxedo-core` has no GUI dependency and owns todo.txt parsing, the Workspace catalogue, the Workspace session, and every write command. The app crate `tuxedo-app` owns gpui-kit/GPUI rendering, the theme, and platform integration (catalogue path discovery, file picker, file watching, appearance), and talks to `tuxedo-core` only through its public API. State management follows idiomatic Rust/GPUI practice.

Opening a Workspace and every command run as a foreground prepare step without I/O, a background step, and a foreground accept step. A single retained GPUI session entity wraps the domain session: replacing an in-flight read cancels a stale load, while writes are serialized through one command queue so every accepted command commits or fails visibly. Session operations do not overlap, stale results cannot affect another Workspace, and mutations check the file they expect before atomic replacement. Failed loads and writes leave confirmed state unchanged. A conflict with an external edit is the exception: it refuses the command and accepts the current disk contents as the new confirmed state.

The List view filters through a text Query (`+project @context pri:A due:today is:open words`). All conditions AND, and several Projects or Contexts may be required at once. Queries are plain text so Saved views can store them; the grammar is versioned in `tuxedo-core`.

## Verification

Domain behavior is tested at the `tuxedo-core` Workspace session against real temporary files. GPUI's test application context covers only what that seam cannot show, such as async ordering and interaction rules. CI runs `cargo fmt`, `cargo clippy` with warnings as errors, and `cargo test` for the workspace on macOS.
