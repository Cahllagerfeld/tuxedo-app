# Build the desktop renderer with Effect UI

**Status** — Accepted and current. Effect UI is the only renderer. The [implementation plan](../effect-ui-plan.md) records the transition.

## Decision

Keep Electron and build a new renderer with Vite, `effect/ui`, `effect/ui/html`, `effect/ui/kit` and Tailwind. Preserve the current inset List layout and remove the app rail and Kanban. Use the same typed operations for mouse, keyboard and menu actions.

Electron provides the window, native dialogs, menus, filesystem integration and packaging. We accept its installation size. The [Rust prototype](https://github.com/Cahllagerfeld/tuxedo-app/pull/266) provides useful interaction and file safety cases. A native host would also require new platform integration. Our priority is to use Effect across the application while keeping the desktop capabilities we already have.

## Ownership

```text
Renderer      DOM events → messages → pure update → model → view
                              ↑          ↓
                      results and       commands
                      subscriptions      ↓
                           Desktop client Layer
                                  ↕
Preload                 validated window.desktop
                                  ↕
Electron main           trusted IPC and lifecycle
                                  ↕
Backend                 session → storage → Todo file
                            ↑                  │
                            └── observation ───┘
```

The Todo file is the source of truth. The backend owns confirmed contents, identity, revision and Undo. The root component owns one displayed snapshot per window and the interaction state that must survive a row disappearing. A renderer reload can reconstruct the snapshot from main. Unsaved text needs explicit protection before a reload or close.

| Boundary                | Responsibility                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts`    | Browser-safe Effect Schema definitions for requests, outcomes and notifications. Use plain data across IPC.                                                         |
| `packages/backend`      | Electron-independent session Layer, parser, pure transformations, conflict checks, atomic persistence and scoped observation.                                       |
| `apps/desktop/electron` | One managed runtime in main, Node filesystem Layer, native adapters, trusted sender checks, admission and shutdown. Keep the sandboxed, isolated preload narrow.    |
| `apps/desktop/src`      | Mount the root with `BrowserHost.mount`. Supply a renderer Layer adapting the Promise bridge to Effects and events to a scoped Stream. Replace that Layer in tests. |

Each process owns its own execution lifetime. Only validated messages cross processes. Keep the existing preload transport. No network listener, general IPC invocation, Node access in the renderer or runtime shared across processes.

The root issues document commands. A row can disappear during filtering, virtualization or completion without cancelling a save. Children receive controlled values as props and emit intent. Keep purely local state such as an open menu with the child. Derive counts, visible items and details from the snapshot, current filters and local date. Use ordinary view functions for stateless markup.

There is no second renderer cache. A successful command already returns confirmed data. Accept it once in the root. Use read operations for startup, external changes and recovery. No routing framework or query cache is needed for a single List surface.

### Renderer modules

Keep the replacement under `apps/desktop/src/renderer`. Import browser-safe contracts and pure projection helpers. Keep backend implementations behind the preload.

| Module                  | Owns                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`, `Desktop.ts` | Mount lifetime, platform Layer, typed bridge failures and event subscription cleanup.                                                                |
| `App.ts`                | Root component, Schema-defined model and messages, session commands, subscription to file changes, and dispatch to pure updates.                     |
| `session.ts`            | Loading, start, ready and recovery transitions, outstanding operation, confirmation checks and saved views keyed by Workspace.                       |
| `reader/`               | List, filters, selection, details and visible row projections. Keep the root's selection tied to its source revision.                                |
| `editor/`               | Quick add and inline editor views, draft transitions, focus requests and submission rules. The draft lives in the root model, outside recycled rows. |
| `quickAdd/`             | Quick add panel root, its page entry and its narrow bridge. It reuses the `editor/` field, suggestions and draft transitions.                        |
| `shell/`                | Window header, Workspace menu, sidebar, Start and Recovery screens, status bar and dialogs.                                                          |

Use typed messages for events and ordinary functions for calculations. Keep DOM focus, commands and subscriptions outside pure updates. For example, render the target row before requesting focus and ignore a late focus request if editing has since started elsewhere.

## A change from keypress to disk

1. Space on a focused Todo item and a click on its checkbox both request the desired completion state. Ignore list shortcuts in inputs, composition sessions and dialogs. The root records the pending operation before issuing one Command. Ignore repeat submissions while busy.
2. Capture the displayed scope, revision, Workspace ID, physical line number and expected raw text. Use `setTodoCompletion`. Main validates the sender and request. The session serializes work through its existing semaphore and checks the persisted Active workspace and path.
3. Reread the Todo file. Check the target against disk, preserving unrelated edits. Calculate completion, Priority metadata and any recurring successor as one change. Replace the file atomically, accepting the new contents and one Undo step together. The UI never speculatively checks a box or generates a successor.
4. The root handles the result as a message. If the item leaves the Open view, move focus to a surviving neighbor or the list's empty state. A single Undo restores the exact pre-write file if the current bytes still match the committed version.

## Reconciliation rules

Keep the existing [desktop outcomes](../../packages/contracts/src/contract.ts). The root tracks its pending request and a high-water mark for observed revisions in the current backend scope. Only one session-changing operation may be in flight. Backend serialization still protects the file if a renderer disappears or misbehaves.

| Input                                  | Root transition                                                                                                                                                                                                                                 |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount or reload                        | Subscribe before the first `readSession`. Main has already run `refreshSession`. Render the Start screen, the ready List or a recovery screen from that result.                                                                                 |
| Workspace created, switched or removed | Accept the matching operation's full `ConfirmedSession`. Change selection, drafts and filters only on a real Workspace change. A failed switch leaves the old screen and observation intact.                                                    |
| Todo operation applied                 | Merge `ConfirmedTodo` into the matching ready session, including revision and replacement or removal of the Undo label. Keep the catalogue. Clear only the submitted draft.                                                                     |
| Conflict                               | Accept the matching confirmed disk contents, explain the refusal and keep unsaved text available to copy. Never attach it to the new occupant of a line.                                                                                        |
| Explicit rejection                     | Retain confirmed contents and draft. Report the reason. Reconcile stale identity errors through a read.                                                                                                                                         |
| External change                        | Main accepts the change before notifying. Record newer revisions even during startup, a switch or another operation. Once idle, read the current session if the displayed revision is behind. Repeat if a newer event arrived during that read. |
| Missing, invalid or ambiguous response | Block further writes. Preserve the last matching display and any draft. Recover with `refreshSession`, and show Retry if that fails. Never replay a mutation or infer that a missing reply means the write failed.                              |
| Saved views                            | Load separately by Workspace ID. Accept a returned list only for the current request and Workspace. Save and delete through the same admission gate. Recover uncertain results with `readSavedViews`. Todo changes leave this resource alone.   |

Compare revisions only within a backend scope. Ignore obsolete request completions. Never install a lower revision, apply a Todo result to a different Workspace or use an event's path to select a file. A new runtime scope requires a fresh session read. A notification is a wake-up signal, so an event for a released observer cannot populate the screen. An unchanged disk refresh preserves Undo.

Protect drafts before allowing a Workspace change, reload, window close or normal quit. Wait for a pending save to settle. If text remains unsaved, let the user return to it or explicitly discard it. Once quit is admitted, close admission synchronously, drain accepted work, stop observation, release platform resources and dispose the main runtime last. Retain the existing ten-second shutdown deadline and failure diagnostics. A forced exit can interrupt a write.

## Consequences

The root now explicitly handles result ordering, recovery and focus. This removes loader invalidation and navigation handoffs, at the cost of testing those transitions directly. Keep separate pure update functions for session results, editor actions and list navigation. One owner need not mean one large function.

This replaced the SvelteKit renderer and route ownership in [ADR 0003](0003-replace-tauri-and-rust-with-electron.md), [ADR 0007](0007-own-renderer-resources-in-sveltekit-route-data.md) and [ADR 0008](0008-simplify-loader-owned-dataflow.md), including the rule against displaying command results. The main-process boundary in [ADR 0004](0004-own-domain-operations-in-the-electron-main-process.md) and backend guarantees in [ADR 0006](0006-use-effect-for-backend-orchestration.md) remain.

Effect UI is [experimental](https://effect.website/blog/effect-ui). Pin a tested release across the workspace. The `effect` catalog in `pnpm-workspace.yaml` pins every Effect package to 4.2.2, and the read-only reference snapshot matches that release. See the upstream examples for [mounting](https://github.com/Effect-TS/effect/blob/41ae3ce/ai-docs/src/90_ui/01_basics/10_entry-module.ts), [command lifetimes](https://github.com/Effect-TS/effect/blob/41ae3ce/ai-docs/src/90_ui/01_basics/40_command-results.ts) and [state ownership](https://github.com/Effect-TS/effect/blob/41ae3ce/ai-docs/src/90_ui/05_state/10_who-owns-the-state.ts). Verify the release against the real browser and sandboxed preload bundles before adopting it.
