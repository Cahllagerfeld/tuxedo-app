# Tuxedo

Tuxedo is a macOS Electron desktop application with an [Effect UI](docs/adr/0009-build-the-desktop-renderer-with-effect-ui.md) renderer. It organizes plain-text Todo files into saved Workspaces and edits them one line at a time, keyboard first. The Todo file stays the source of truth, and Tuxedo never rewrites lines you did not change. The [Effect UI plan](docs/effect-ui-plan.md) records how the app moved from SvelteKit to Effect UI.

## Workspaces

On startup Tuxedo restores the Active workspace. Before any Workspace exists it shows an empty List: type the first Todo item and press Enter, and Tuxedo creates the Todo file and its Workspace together. The footer names the file, `todo.txt` in Documents by default, and **Change…** picks another location. Nothing is written until that first item. An existing `todo.txt` there is never replaced: Tuxedo offers to open it and suggests a free name such as `todo 2.txt` for the new file.

**Open Todo file…** (⌘O) and **New Todo file…** (⇧⌘N) use the native dialogs and open the chosen file straight away. Any filename such as `work.txt` works. The Workspace takes its name from the file and gets an unused color, and **Rename or recolor…** in its options changes both. Opening a file that is already saved switches to its Workspace. Cancelling a dialog changes nothing.

Setup validates Workspace names and canonical file references before creating a file. A Save selection authorizes creation or the replacement the native dialog confirmed. Opening an existing file never rewrites it. If a file changes after Save selection, select it again before replacing it. If the file is saved but the catalogue cannot be written, setup reports the saved location and keeps the form, and submitting again connects that file without rewriting it.

The Workspace switcher sits at the top of the sidebar, or in the header while the sidebar is collapsed (⌘B). Press ⌘P to open it. It switches Workspaces, opens or creates a Todo file, renames or recolors a Workspace, and removes one after confirmation without opening or deleting its Todo file. A failed switch keeps the current List and Undo. When the Active workspace’s Todo file cannot open, Tuxedo lists the saved Workspaces beside the reason, with **Locate file…** for a moved file and **Try again**.

## The List

The sidebar holds the Today, All, Open and Completed overview (⌘1 to ⌘4), the Workspace's saved views and the Due date, Project, Context and Priority filters. The List toolbar offers text search (⌘F), file or Due date sorting and Show deferred. Sorting and Show deferred are saved as Workspace preferences. Press ⇧⌘S to save the current search, overview choice and filters as a view. Applying a view replaces them and keeps absent selections, which match nothing. Saved views load once per Workspace, and a failed read offers Retry without hiding the List. Details show one Todo item with its complete stored line. Due date categories and deferred items follow the local date, which updates at midnight, when the window becomes visible and when the computer resumes from sleep.

Today shows open items that are due today or overdue, and items whose Show from date has arrived, which stay until you complete or reschedule them even if they are due later. Deferred items never appear, even when overdue or with Show deferred on, and invalid dates do not count. The order is fixed: overdue, due today, then the rest, each by Priority and then file order. Sorting, Show deferred and the Due date filter are disabled in Today, items cannot be reordered, and opening it clears the Due date filter. The saved sorting and Show deferred preferences do not change. Search and the Project, Context and Priority filters still narrow it, and saved views can keep it. Tuxedo always starts in All.

Press ⌘N to focus Quick add, type a line and press Enter to append it. Tuxedo adds today's Creation date when the line has none and keeps the rest as typed. The field clears once the save is confirmed. If the current view, filters or deferral hide the new item, a notice says where it went. Pasting several lines shows a message instead of joining them.

Press ⌃⌥N in any app, or choose **Quick Add…** from the Dock menu, to open the Quick add panel over what you are doing. It appends to the Active workspace's Todo file, which it names, with the same suggestions and rules as Quick add. Enter saves and closes the panel, and Escape discards the text and closes it. Clicking elsewhere or pressing ⌃⌥N again hides it and keeps the text for next time. If a save fails, the panel keeps the text and says why. The panel works while the Tuxedo window is closed, as long as Tuxedo is running. Without an open Todo file the shortcut opens Tuxedo instead, unless the panel still holds unsaved text. The shortcut is fixed for now.

While you type a `+Project` or `@Context` in Quick add or the inline editor, a list suggests matching Projects and Contexts from every Todo item in the file, including hidden and completed ones. Matching ignores case, and spellings that differ only by case appear separately. A bare `+` or `@` starts the list, and `+` or `@` inside a word, as in `sam@example.com` or `2+2`, does not. ↑ and ↓ move the highlight, and Tab or a click inserts the highlighted token as written. Enter still saves the line exactly as typed. Escape closes the list first, and the next Escape discards the draft.

A standalone lowercase `due:` or `t:` before the caret starts a date list with Today, Tomorrow, This weekend (Saturday, or today on a weekend), Next week (the coming Monday) and In one week, showing each label with its date from your local calendar and listing each date once. Typing narrows the list by a label prefix such as `tom` or the start of a date such as `20`. A weekday such as `fri` or `Tuesday` offers Next Friday or Next Tuesday, always after today, and a shortcut such as `3d`, `2w` or `1m` offers In 3 days, In 2 weeks or In 1 month, keeping the day of the month or using the target month's last day. Tab or a click replaces only that token with `due:YYYY-MM-DD` or `t:YYYY-MM-DD`. Enter saves exactly what you typed, so `due:tomorrow` or `t:3d` stays as written, and dates can still be typed in full.

With a Todo item focused, use ↑ and ↓ to move and Enter or E to edit its complete stored line in place. Enter saves, Escape discards and leaving the field keeps the text. If a search or filter hides the item, its editor stays pinned above the List. Space or the checkbox completes or reopens an item. On an open item, D sets its Due date and S defers it until a Show from date, as do **Set due date** and **Defer until** in the row menu. A compact picker offers the same local dates as the date list, starting tomorrow for a deferral, and focuses the first one, so D then Enter makes an item due today and S then Enter defers it until tomorrow. Below them the item's current date, or Pick a date…, opens a calendar that marks today and the selected date. Arrow keys move by day or week, Page Up and Page Down change the month, and a click or Enter picks a day at once. Escape closes the calendar first. Deferral disables today and earlier days. The picker can also clear an existing date, and Escape cancels. Tuxedo replaces only that item's effective `due:` or `t:` token or appends one, and clearing removes every token of that key. Deferring never changes the Due date, hides the item until its Show from date unless Show deferred is on, and one Undo restores the line. Delete or Backspace asks before removing it. ⌥↑ and ⌥↓ move it while the List is sorted by file order, except in Today. Select items in the toolbar to complete, reopen or delete several at once, and press Escape to leave selection mode. Press ⌘Z outside text fields, or use the header Undo button, to undo the last file change.

## Todo-file behavior

Completion records the local date and stores Priority as `pri:A` metadata. Reopening restores a valid single-letter Priority. An edit that adds or removes the leading `x` follows the same rules. The parser also accepts legacy completed items with a leading Priority or no Completion date.

Configure recurrence with `rec:1d`, `rec:2w`, `rec:1m` or `rec:1y`, using positive whole numbers. The last `rec:` token wins. Completing a recurring item adds one open successor immediately after it, with a Due date relative to the Completion date and today's Creation date. Month and year intervals clamp to month-end. Unsupported rules such as `rec:+1w` complete normally with a notice, and date overflow rejects the whole change. A valid Show from keeps its lead time before the new Due date. An absolute Show from without a valid Due date is omitted from the successor, and malformed or unsupported `t:` tokens are copied unchanged.

Generation adds `tuxedo-generated:1` to the original and leaves it off the successor. Any existing value of that key prevents another generation, so Tuxedo refuses edits that remove it and external tools must keep it. Editing completed history never generates a successor. Reopening the original leaves its successor alone. One Undo restores the exact file from before the completion.

Edits keep spelling, spacing, unknown and repeated tokens, skipped lines, line endings, a leading byte order mark and the final-newline state. `board:` and `board-done:` tokens from the retired Kanban board stay as plain metadata, and a recurring item's successor omits them.

## Safe writes and recovery

The List runs one write at a time and ignores commands for a revision it no longer displays. Inline edits require the exact file the List displays, so any change on disk refuses the save, even an identical line inserted above the edited one. Once the List displays new items that were only added at the end, such as from the Quick add panel, the edit continues, unless one of them repeats the edited line. The draft then moves to a read-only panel where you can copy it and discard it to return to the refreshed List. A Quick add conflict keeps its text in the field. The Quick add panel shows no List, so it appends to whatever the file contains when you press Enter. Completion and deletion check only their target line and keep unrelated external edits.

Before a Workspace switch, opening or creating a Todo file, or removing the Active workspace, Tuxedo asks whether to return to unsaved text or discard it. Closing the window, reloading and quitting ask the same in a native dialog and first wait up to 30 seconds for a pending save. Just before replacing the Todo file, the backend checks that its bytes still match what it read and refuses the write if not. An external save landing between that check and the rename can still be overwritten.

A rejection shows its message and reconciles disk before the next write. A conflict shows the confirmed disk contents. A lost or invalid reply, including no reply within 30 seconds, blocks writes and recovers through a read. The write is never resubmitted and may still have been saved. A read that fails keeps the last display and offers Retry. External edits reload the Todo file and show a notice when its parsed contents change.

Metadata lives in Electron's application-data directory as version-1 `workspaces.json` and `saved-views.json`. Removing a Workspace never deletes its Todo file. Set `TUXEDO_USER_DATA` to a temporary directory to isolate development and test data.

## Development

Prerequisites are macOS and [devenv](https://devenv.sh), which provides Node.js 24 and pnpm. Domain terms are in `GLOSSARY.md`, decisions in `docs/adr/`, and `examples/todo.txt` demonstrates every supported Todo-file case. Install with `devenv shell -- pnpm install --frozen-lockfile` and launch with `devenv shell -- env -u ELECTRON_RUN_AS_NODE pnpm dev`. Vite and vite-plugin-electron build main and preload and serve the renderer at `http://127.0.0.1:1420` with hot reload. Ctrl-C stops the app.

The private pnpm workspace has one root lockfile and three packages.

| Package                                    | Owns                                                                                                                                                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop` (`@tuxedo/desktop`)         | `electron/` holds main, the isolated preload, the managed Effect runtime, the Promise bridge, native adapters and shutdown. `src/renderer/` holds the Effect UI renderer, built by `vite.config.ts`. `scripts/` holds native test and packaging scripts. |
| `packages/backend` (`@tuxedo/backend`)     | Electron-independent Workspace session Layer, todo.txt parsing, catalogue persistence, operation serialization, conflict checks, atomic writes, Undo and scoped observation.                                                                             |
| `packages/contracts` (`@tuxedo/contracts`) | Browser-safe Effect Schemas, DTOs and the typed `window.desktop` contract shared by renderer, preload, main and backend.                                                                                                                                 |

The renderer reaches the backend only through validated `window.desktop` commands. Main forwards file-change and system-resume signals to the renderer, which reports draft status back for the close, reload and quit guard. Backend and contracts export TypeScript source and have no build step. Check or test them alone with `pnpm --filter @tuxedo/backend check` or `test`, and the same for `@tuxedo/contracts`.

Run root commands as `devenv shell -- pnpm <command>`. Prefix native commands (`dev`, `test:electron`, `test:package`, `package:macos`) with `env -u ELECTRON_RUN_AS_NODE`, and do not run them together because development uses port 1420.

| Command         | Does                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`         | Keeps the `effect` catalog on the `.repos/effect` version, then type-checks contracts, backend, main, preload and the renderer and checks import boundaries. |
| `test:unit`     | Runs renderer specs in Node Vitest.                                                                                                                          |
| `test:backend`  | Runs contracts, backend and desktop Promise bridge tests with real temporary files.                                                                          |
| `lint`          | Runs Oxlint with type-aware rules over the repository, configured in `.oxlintrc.json`. `lint:fix` applies safe fixes.                                        |
| `format:check`  | Checks formatting with oxfmt, configured in `.oxfmtrc.json`. `format` writes it.                                                                             |
| `build`         | Writes the renderer to `apps/desktop/build` and main and preload to `apps/desktop/dist-electron`.                                                            |
| `test:electron` | Builds and launches real Electron with temporary data to exercise protocol loading, the trusted preload and IPC, and core workflows.                         |
| `package:macos` | Packages an unsigned app at `apps/desktop/out/Tuxedo-darwin-<arch>/Tuxedo.app`.                                                                              |
| `test:package`  | Packages again, copies the app outside the checkout and repeats the workflows against the real executable.                                                   |

`pnpm install` installs [lefthook](https://lefthook.dev) Git hooks from `lefthook.yml`: each commit formats staged files with oxfmt and lints staged scripts with Oxlint. CI runs `format:check` and `lint` in a separate job.

Electron tests keep windows hidden. Run `test:electron:visible` or `test:package -- --visible` to show the app.

### Task cache

Root commands run Turborepo through `scripts/turbo.mjs`, which fixes the working directory, keeps the cache local and hashes the checkout path, OS release, architecture and Node version. Use `pnpm turbo run <task>` for custom combinations. Only `build` is cached, with a strict environment allowlist in `turbo.json`. Add any new output-affecting environment variable there. Checks, tests, packaging and development always run. Inspect prerequisites with `pnpm turbo run build --dry=json`.

## Local macOS application

`package:macos` stages the bundled ESM main and backend, the sandboxed CommonJS preload, the static renderer and package metadata in a temporary allowlisted directory. Runtime dependencies are bundled, and sources, tests and pnpm's dependency tree are excluded. Launch the result with `open apps/desktop/out/Tuxedo-darwin-arm64/Tuxedo.app`, or run `Contents/MacOS/Tuxedo` with a temporary `TUXEDO_USER_DATA`. The renderer loads through a custom protocol with a content security policy, and the development origin is ignored in packaged apps.

Automated workflows replace the native Save and Open dialogs. Check them by hand in the packaged app with the suggested `todo.txt`, another filename and directory, existing-file replacement and cancellation. Signing, notarization, installers, automatic updates and Windows or Linux support are not provided.
