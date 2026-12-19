# AGENTS.md

Native todo.txt desktop app in Rust (Cargo workspace), one Todo file per window:

- `crates/tuxedo-core`: the todo.txt engine. Parsing, the single-file session, every write, Undo, the Query. No UI dependencies.
- `crates/tuxedo-app`: the GPUI (gpui-kit) desktop app.

Run tools via devenv: `devenv shell -- cargo|gh ...`.

## Context pointers

- Before writing or reviewing code: [CODING_STANDARDS.md](CODING_STANDARDS.md).
- Decisions: [docs/adr/](docs/adr/).

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage labels

Use the default five triage labels. See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

Before exploring the codebase, read `GLOSSARY.md` and the relevant `docs/adr/` decisions. See [docs/agents/domain.md](docs/agents/domain.md).

## Testing

- Write the smallest set of tests that protects meaningful behavior: core user workflows, non-trivial logic, bug regressions, and failures that could lose data or break the todo.txt file. Judge tests by the distinct risk they cover, not counts or coverage.
- Extend existing tests where practical. Skip tests for trivial wiring, implementation details, or behavior another layer already covers.
- Use the narrowest boundary that proves the behavior: `tuxedo-core` against real temporary files first; GPUI test contexts only for async ordering and interaction rules the core cannot show.
- Keep tests deterministic: explicit synchronization, no sleeps, no dependence on timing, test order, or external services.

## Finishing work

- Keep [examples/todo.txt](examples/todo.txt) covering every todo.txt case the product supports; update it in the same change as the behavior.
- New commit per change, never amend.
- Before finishing, run (all must pass, as in CI):
  - `devenv shell -- cargo fmt --all --check`
  - `devenv shell -- cargo clippy --workspace --all-targets --locked -- -D warnings`
  - `devenv shell -- cargo test --workspace --locked`
- Delete emptied folders and session temp files.
