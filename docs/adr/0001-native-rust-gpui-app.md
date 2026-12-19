# 0001: Native Rust app with GPUI and gpui-kit

Tuxedo is a native desktop app in Rust. The UI uses [GPUI](https://www.gpui.rs) with gpui-kit components, both from crates.io at their latest versions.

- A natively rendered binary is small and starts fast.
- macOS is the first target. The visual design and the app code use nothing Mac-only (GPUI has its own per-platform backends), so Windows and Linux stay possible.
- Light and dark follow the system appearance.
- Two crates: `tuxedo-core` (todo.txt engine, no UI dependencies) and `tuxedo-app` (GPUI app). The app uses only the core's public API.
- File I/O never runs on the UI thread: a command is prepared on the UI thread without I/O, executed in the background, and its result accepted on the UI thread.
