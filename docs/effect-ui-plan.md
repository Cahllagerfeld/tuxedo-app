# Tuxedo on Electron and Effect UI

This is the plan that moved the desktop app from SvelteKit to Effect UI. [ADR 0009](adr/0009-build-the-desktop-renderer-with-effect-ui.md) describes the runtime and data flow. The [Rust PR](https://github.com/Cahllagerfeld/tuxedo-app/pull/266) informed the keyboard and editing experience.

**All five phases are complete.** Effect UI is the only renderer. The cutover removed SvelteKit, Kanban, the structured editor, their retired desktop commands and the temporary build selector. The [README](../README.md) describes the current app.

## Cutover verification

A clean frozen install built a macOS app that launched from a copy outside the checkout without a dev server. The previous SvelteKit package reopened the same version-1 catalogue, saved views and edited Todo file without rewriting them. Packaged checks covered keyboard navigation, focus after editing and external changes, accessible names, reduced motion and wide light and narrow dark layouts.

On the same Apple silicon Mac, each package opened a 10,000-item file three times with a fresh profile. Times and working sets below are medians. Startup ended when the first row appeared. Search narrowed the List to one match. Both interaction measurements included two animation frames after the result changed.

| Measurement      | SvelteKit | Effect UI |
| ---------------- | --------: | --------: |
| Startup          |    805 ms |    743 ms |
| Idle working set |   541 MiB |   541 MiB |
| Search           |     44 ms |     44 ms |
| Clear search     |     68 ms |     50 ms |
| App size on disk | 254.0 MiB | 253.4 MiB |

Startup varied from 712 to 842 ms for SvelteKit and 534 to 2,558 ms for Effect UI. Three launches are too few to establish a speedup. The working set sums Electron process measurements two seconds after rendering and can count shared memory more than once.

The original plan follows.

## What changes on screen

Keep the current window frame, inset rounded surface, collapsible sidebar, dense List, optional details pane and bottom status bar. Remove the narrow strip of icons to the left of the sidebar. With only one List there is no need to switch between List and Kanban.

**Recommended layout** — keep named, colored Workspaces and put their switcher at the top of the sidebar. A Workspace chooses a file. A saved view chooses which items you see in that file. Keep both close together, with an explicit divider.

```text
  ● ● ●      Toggle sidebar    Undo
 ╭───────────────────┬─────────────────────────────────────────────────────╮
 │ ● Work          ▾ │ Open · 12             Search   Sort   Show deferred │
 ├───────────────────┼─────────────────────────────────────────────────────┤
 │ Overview          │ + Add a Todo item…                               ⌘N │
 │   All          17 │                                                     │
 │   Open         12 │ □ A  Review proposal          +Launch @desk   Today │
 │   Completed     5 │ □    Call supplier             +Launch @phone   Fri │
 │                   │ □    Send release notes                      18 Jan │
 │ Saved views       │                                                     │
 │   Launch calls    │                                                     │
 │   Waiting on me   │                                                     │
 │                   │                                                     │
 │ Find a filter…    │                                                     │
 │   Due date      ▸ │                                                     │
 │   Projects      ▸ │                                                     │
 │   Contexts      ▸ ├─────────────────────────────────────────────────────┤
 │   Priority      ▸ │ Work · work.txt · 17 parsed · 5 completed · 12 open │
 ╰───────────────────┴─────────────────────────────────────────────────────╯
```

Selecting **Work** opens the Workspace menu to switch files, create a Workspace or remove a reference. Selecting **Launch calls** applies its saved filters inside Work. With the sidebar collapsed, the window menu still offers Workspace switching. Without a saved Workspace the Start screen takes the first Todo item, and the Recovery screen explains a Todo file that cannot open.

| Area    | Proposed behavior                                                                                                                                                                              |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Window  | Reuse the current 40 px draggable header, 16 rem sidebar, light and dark tokens, typefaces, spacing and row density. Preserve macOS window controls and keyboard focus indicators.             |
| Sidebar | Pin the Workspace switcher. Move saved views from the List toolbar to a collapsible section. Keep All, Open, Completed and the searchable filters. Today and Upcoming remain Due date filters. |
| List    | Keep text search, result count, Show deferred, file or Due date sorting, selection mode and reordering in file order. Quick add sits above the scrolling rows.                                 |
| Details | Keep the optional resizable pane and narrow-window sheet for inspection. Use an explicit Details action. Enter on a row now edits it.                                                          |
| Status  | Keep file identity, whole-file counts, Skipped lines and operation feedback. Filtered counts stay in the List toolbar.                                                                         |

The switcher, saved view placement and Details action are design recommendations. Quick add, inline raw-line editing, the existing layout and removal of the app rail and Kanban define the scope. A separate Recent files catalogue, a new search language and a second structured editor are outside this plan.

## A keyboard-first edit

1. Press **⌘N** and type `(A) Call Sam +Launch @phone due:2027-01-18`. Enter appends one line. Apply today's local Creation date when omitted, following current creation behavior. Clear the field only after confirmation and leave it ready for another item. If filters hide the new item, explain where it went.
2. Press **⌘F** to search. With focus on the List, use **↑/↓** to move and **Enter** or **E** to edit the selected line in place. Show the complete stored line, including dates and metadata. Enter saves, Escape discards, and blur leaves dirty text intact. Validation errors stay next to the input.
3. **Space** toggles completion from the List. **⌘Z** undoes the last file change. In text fields it belongs to text editing. A dialog, active text composition or input focus takes precedence over List shortcuts. Menu and button actions use the same commands.
4. If the file changes underneath an edit, keep the draft visible and copyable. Detach it from the stale target, disable submission and explain how to return to the refreshed List. Protect Quick add text too. Never silently move a draft to another Workspace.

### Raw-line contract

Two narrow commands, added alongside the old form operations during migration, now replace them. They reuse the existing outcome schemas and revision checks.

| Command          | Captured request                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `appendTodoLine` | Scope, revision, Workspace ID and one raw line. Verify the whole confirmed file before appending.                                           |
| `editTodoLine`   | The same identity, physical line number, expected original text and replacement raw line. Require the exact confirmed file for raw editing. |

Raw edits use a stricter check than the current targeted edit. For example, inserting an identical line above the edited item can leave the same text at the same line number. Compare the disk bytes with the backend's retained contents before applying the edit. Even an unrelated external save can therefore require review. Keep the draft and refuse the write. This requires no extra file data in IPC.

Validate one nonblank line without CR or LF through shared Schema constraints. Reject multiline paste before an input can silently flatten it. Use the backend parser to require a valid Todo item with a plain description. Do not round-trip the line through the existing form fields, which split tokens and normalize whitespace. An unchanged edit must leave bytes and Undo intact.

Preserve spelling, spacing, duplicate and unknown tokens, and untouched lines including skipped lines, the file-leading BOM, mixed endings and final-newline state. Keep `board:` and `board-done:` as opaque metadata. No file cleanup or automatic conversion. Support the current `due:`, `t:`, `rec:`, `pri:` and `tuxedo-generated:` behavior. Route completion transitions through the same rules as Space, including Priority conversion, successor generation once and protection of an existing generation marker. Editing completed history must never generate another successor. Reject ambiguous edits with an actionable message.

## Implementation order

Each step should leave the default app usable. Build the replacement through a separate Vite HTML entry selected at build time during development and tests. Both builds use the same host, preload and backend. Run one renderer per window and use disposable data for migration tests. Ship only one renderer after cutover.

### 1. Prove the runtime and the layout

- Effect, platform-node and `@effect/vitest` share the 4.2.2 pin in the `effect` catalog, matching the read-only reference. Check installed declarations against the upstream examples in ADR 0009. Keep the read-only reference untouched during implementation.
- Add the plain Vite entry, Tailwind theme and browser tests under `apps/desktop`. Document the temporary renderer boundary in the coding standards. Give each build distinct outputs and cache inputs. Keep the existing custom protocol, content security policy and preload restrictions.
- Mount the root, install the Desktop client Layer, subscribe to changes and display the confirmed session read-only. Reuse the current design tokens and icons where practical. Capture comparable screenshots of the existing and proposed layouts at wide and narrow widths, in both themes.

**Exit check** — a real Electron launch opens an existing catalogue and renders the correct List. A copied macOS app loads its bundled assets and isolated preload outside the checkout. Verify no Node capabilities reach the renderer.

### 2. Prove one complete write before building more screens

- Implement Space, checkbox completion, Undo, pending feedback, external refresh and read-only recovery. Reuse `setTodoCompletion`, `undoTodo`, `readSession` and `refreshSession` from the existing bridge.
- Drive the root through Effect UI tests with a substitute Desktop Layer. Use deferred outcomes to deliver an external change during a write, lose a reply after commit and send a stale result after a switch.

**Exit check** — completing a recurring Todo item writes exactly one successor. Undo restores the original bytes. A lost reply leads to a read with no repeated write. A disappearing row cannot cancel the operation.

### 3. Restore Workspace navigation and filtering

- Implement the Start and Recovery screens, startup restoration, the sidebar switcher, creation with native Open and Save dialogs, removal with confirmation and recovery from missing files. Keep version-1 `workspaces.json` and `saved-views.json` compatible.
- Reuse pure filter and summary logic. Restore saved views, deferred visibility, sorting, text search, details and selection. Recompute relative dates at local midnight and on resume. Only load saved views on Workspace change or explicit recovery.

**Exit check** — an old catalogue and its saved views work without conversion. A failed switch keeps the previous List and Undo. Removing a Workspace leaves its file untouched. A saved-view failure does not hide a readable Todo file.

### 4. Deliver Quick add and inline editing

- Add both line operations through contracts, backend, main, preload and the typed renderer client. Reuse the session semaphore, parser and atomic writer. Recheck the exact input bytes just before rename and refuse if they changed during preparation. A small race with external writers remains between check and rename.
- Implement editing, deletion, bulk actions and file-order reordering. Keep the active editor mounted or pinned during virtualization. Guard close, quit, reload, filter changes and Workspace switches against losing unsaved text. Treat a leading BOM as file metadata before parsing the first line and preserve it even when deleting that item.
- Update [examples/todo.txt](../examples/todo.txt) with the new behavior in the same functional changes. Test actual temporary files for byte preservation, duplicate lines, recurrence, conflicts, permission errors and Undo.

**Exit check** — complete the keyboard workflow above in Electron. Insert an identical line externally during an edit, switch filters and try closing the window during a delayed save. Confirm no write targets the wrong line and no draft disappears silently.

### 5. Switch the default and remove the old renderer

- Compare startup, idle memory, packaged size and List interaction with the current app on the same Mac and a 10,000-item fixture. Check keyboard navigation, focus restoration, screen reader labels, reduced motion and both themes.
- Retire SvelteKit routes, loader invalidation, old form commands, Kanban operations, rail, obsolete dependencies and temporary build selection. Remove board-specific schemas only after verifying ordinary parsing and raw editing preserve existing metadata. Retain tests for the underlying file guarantees.
- Update the glossary, examples, agent instructions, coding standards, README, superseded ADR references, build outputs, CI and package checks together. Verify clean installation and launch from a copied package with no development server.

**Exit check** — run each command below after structural changes. Use explicit gates for races. Keep the previous build available for rollback and verify that it can reopen the same disposable files and catalogue.

```sh
devenv shell -- pnpm check
devenv shell -- pnpm test:unit
devenv shell -- pnpm test:backend
devenv shell -- pnpm lint
devenv shell -- pnpm build
devenv shell -- env -u ELECTRON_RUN_AS_NODE pnpm test:electron
devenv shell -- env -u ELECTRON_RUN_AS_NODE pnpm test:package
```
