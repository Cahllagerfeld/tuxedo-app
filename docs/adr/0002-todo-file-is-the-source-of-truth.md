# 0002: The Todo file is the source of truth

Tuxedo stores task data only in the person's todo.txt file, which must stay usable by any other todo.txt tool.

- **Plain todo.txt.** Extensions are `key:value` Metadata tokens only (`due:`, `rec:`, `pri:`, `tuxedo-generated:`). Unknown tokens, `t:` included, are preserved untouched.
- **Byte preservation.** A write changes only the lines it targets; every other line (blank and Skipped lines included), its line ending and the BOM keep their bytes. The file's final-newline state is kept unless the last line itself is removed.
- **Atomic writes.** Each write goes to an adjacent temporary file, is synced, renamed over the Todo file, and the directory is synced. The path is resolved once on open, so writes go to a symlink's target and the link survives.
- **Conflict refusal.** Each write rereads the Todo file first and again right before the rename. If what the write depends on changed, it writes nothing and reports a Conflict; it never retargets or overwrites an External change. A tiny window between that last check and the rename remains by design.
