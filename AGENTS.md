# AGENTS.md

Native todo.txt desktop app in Rust (Cargo workspace):

- `crates/tuxedo-core`: domain. todo.txt parsing, Queries, the Workspace catalogue and session, Saved views, every file write. No UI dependencies.
- `crates/tuxedo-app`: the GPUI (gpui-kit) desktop app, binary `tuxedo`.

Run tools via devenv: `devenv shell -- cargo|gh ...`.

## Context pointers

- Before writing or reviewing code: [CODING_STANDARDS.md](CODING_STANDARDS.md).
- Architecture: [docs/adr/0001-build-tuxedo-as-a-native-rust-gpui-app.md](docs/adr/0001-build-tuxedo-as-a-native-rust-gpui-app.md).

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage labels

Use the default five triage labels. See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain docs

Before exploring the codebase, read the single-context `GLOSSARY.md` and relevant `docs/adr/` decisions. See [docs/agents/domain.md](docs/agents/domain.md).

## Testing

- Write the smallest set of tests that protects meaningful behavior: core user workflows, non-trivial logic, bug regressions, and failures that could lose data or break contracts. Judge tests by the distinct risk they cover, not test counts or coverage percentages.
- Extend existing tests where practical. Skip tests for trivial wiring, implementation details, or behavior already covered unless another layer catches a distinct failure. Documentation-only and cosmetic changes usually need no new tests.
- Use the narrowest test boundary that proves the behavior: `tuxedo-core` against real temporary files first; GPUI test contexts only for async ordering and interaction rules the core cannot show.
- Keep tests deterministic and isolated. Use explicit synchronization for async behavior instead of sleeps; avoid dependence on timing, test order, or external services. Treat CI runtime, flakiness, and maintenance cost as part of each test's cost.

## Finishing work

- Keep [examples/todo.txt](examples/todo.txt) covering all cases supported by the product. Whenever functionality is added, changed, or removed, update the example Todo file in the same change.
- New commit per change, never amend.
- Before finishing, run (all must pass, as in CI):
  - `devenv shell -- cargo fmt --all --check`
  - `devenv shell -- cargo clippy --workspace --all-targets --locked -- -D warnings`
  - `devenv shell -- cargo test --workspace --locked`
- Delete emptied folders and session temp files.
