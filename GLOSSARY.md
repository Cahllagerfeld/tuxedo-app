# Tuxedo

Tuxedo organizes a person's todo.txt files into saved workspaces so they can return to and switch between those files easily.

## Language

**Workspace**:
A saved, user-named reference to one todo file, identified by a stable opaque ID and distinguished by a color. Workspace names and Todo-file references are each unique.
_Avoid_: Folder, project, profile

**Todo file**:
The plain-text todo.txt-format file a Workspace references. It remains the source of truth for its tasks.
_Avoid_: Workspace file, workspace root

**Todo item**:
A parsed task represented by one line in a Todo file. A Todo item is either open or completed.
_Avoid_: Task, todo

**Open Todo item**:
A Todo item without a completion marker or Completion date. Uncompleting a Todo item returns it to this state while preserving its Creation date and remaining content.
_Avoid_: Active Todo item, pending Todo item

**Completed Todo item**:
A Todo item with a completion marker that remains part of its Todo file. Completing it in Tuxedo records the current local Completion date and retains its position. The parser also accepts legacy completed items without a Completion date.
_Avoid_: Archived Todo item, Done Todo item

**Todo item deletion**:
The permanent removal of a Todo item's line from its Todo file. It is distinct from completing a Todo item, and the deleted line no longer exists in the file.
_Avoid_: Archive, remove, clear

**Raw line**:
The complete stored text of one Todo item, including dates, Priority and metadata. Tuxedo accepts one nonblank line without CR or LF that the backend parses as a Todo item with a plain description.

**Todo-item creation**:
Appending one Raw line to the Active workspace's Todo file through Quick add or the Quick add panel. An omitted Creation date becomes today's local date. Quick add also appends the Project and Context the List is limited to when the line omits them, and in Today a Due date of today when the line has no `due:` or `t:`. The Quick add panel appends none of these.

**Todo-item editing**:
Replacing one Todo item's Raw line in place through the inline editor while retaining its physical-line position and line ending. It requires the exact Todo file the List displays. Adding or removing the leading `x` follows completion rules, and editing completed history never generates a successor.

**Draft**:
Unsaved Raw line text in Quick add, the Quick add panel or the inline editor. A conflict detaches it from its target as read-only text to copy. Tuxedo asks before a Workspace change, close, reload or quit would discard it.

**Todo-item reordering**:
Moving the displayed Todo items among their existing physical-line positions. Hidden Todo items, blank lines, skipped lines, and each position's line ending remain in place. It requires file sort order and is unavailable in Today and Upcoming.

**Legacy board metadata**:
`board:` and `board-done:` tokens written by the retired Kanban board. Tuxedo keeps them as opaque metadata through edits, completion, reopening and moves. A Recurring Todo item's successor omits them.
_Avoid_: Board assignment, Kanban column

**Undo last change**:
Restoring the Active workspace's Todo file to its state before the most recent successful Todo-item creation, edit, completion, uncompletion, deletion, reordering, or bulk completion, reopening or deletion. Only one change can be undone. Switching Workspaces, closing the app, or discovering an external Todo-file change clears that opportunity.

**Completion date**:
The local calendar date on which an open Todo item became completed.

**Creation date**:
The optional calendar date recorded for a Todo item's creation.

**Due date**:
The optional valid calendar date in a Todo item's effective `due:YYYY-MM-DD` value. Overdue dates precede today, Today dates equal today, and Upcoming dates follow today in the user's local calendar. Absent or malformed values belong to No due date.

**Show from date**:
The optional valid absolute date in a Todo item's effective `t:YYYY-MM-DD` value. An open Todo item with a future Show from date is deferred until that local calendar date. From that date it belongs to Today until it is completed or rescheduled.

**Show deferred**:
A saved Workspace preference that includes deferred open Todo items alongside actionable items. It is independent of filters and saved views. Today ignores it.

**Place**:
What the List shows and is titled after: Today, Upcoming, Open, Completed, one Project, one Context or a saved view. The sidebar lists places, exactly one is current, and filters and search narrow it until another place is chosen. A Project or Context place lists open Todo items and stays current after its last open item, until the Todo file no longer names it.
_Avoid_: Overview, facet filter

**Upcoming**:
The built-in place for open Todo items with a Due date after the current local date, always sorted by Due date. Unlike Today it follows Show deferred.

**Today**:
The built-in view of open Todo items that are not deferred and have a Due date or Show from date on or before the current local date. Its order is fixed: overdue, due today, then items present only through their Show from date, each by Priority and then physical-line position. It is broader than Today dates, which only equal today, and does not combine with the Due-date filter.
_Avoid_: Agenda, My Day

**Todo-file summary**:
A read-only projection of one parsed Todo file: its items and skipped lines, counts of total, open, and completed Todo items, and a Skipped-line count. Without a loaded Todo file it is empty, and it does not filter Todo items.

**Todo-file observation**:
Observation of the Active workspace's loaded Todo file for external disk changes. Debounced change signals refresh confirmed data, including relevant signals received during another Workspace session operation. A changed parsed summary reports an info notice, and a stably unreadable Todo file enters the Empty state with a warning.

**Facet**:
A distinct, locale-sorted collection of exact parsed values for one Todo-item attribute, such as Projects, Contexts, or Priorities. Facets preserve source spelling and do not merge values that differ only by case.

**Project**:
An exact `+`-prefixed token parsed from a Todo item. Projects with different spelling are distinct.

**Context**:
An exact `@`-prefixed token parsed from a Todo item. Contexts with different spelling are distinct.

**Skipped line**:
A non-empty Todo-file line that could not be parsed as a Todo item. It is reported separately from parsed Todo-item counts.

**Priority**:
An uppercase letter parsed from a leading Priority token in an open Todo item or a legacy completed Todo item. Completion stores it as `pri:A` metadata, and uncompletion restores a valid single-letter Priority. Priority facets expose leading Priority values and their Todo-item counts in the selected completion view or Today. `pri:` metadata is not a Priority facet.

**Active workspace**:
The most recently successfully selected Workspace and the one the app attempts to open on startup. A failed switch does not change it.

**Workspace session snapshot**:
The coherent state returned after a Workspace lifecycle operation: the persisted Workspace catalogue and, when a Workspace is successfully opened or created, that active Workspace's loaded Todo file.

**Workspace session**:
The current in-app state of the Workspace catalogue and whether the Active workspace's Todo file is loaded. It is Loading, Empty, Ready, or unavailable because the Workspace catalogue cannot be read.

**Workspace session operation**:
An operation that updates confirmed Workspace session data, including restoration, Workspace creation, switching or deletion, and Todo-item creation, editing, completion, deletion or reordering. Workspace session operations do not overlap. A write whose reply is lost or invalid blocks further writes until a read recovers the confirmed session, and it is never resubmitted.

**Workspace session restoration**:
The startup attempt to return the Workspace session snapshot for the saved Active workspace. If its Todo file cannot open, the Workspace catalogue remains available and the app enters the Empty state with a warning.

**Workspace operation failure**:
An unsuccessful user-initiated Workspace creation, switch, or deletion. It reports an error notice, clears on the next Workspace operation, and leaves the current Workspace session snapshot unchanged.

**Workspace editing**:
Changing a saved Workspace's name and color. It never changes the Todo file, and Undo stays available.

**Todo-file location**:
Pointing a saved Workspace at the new path of its moved or renamed Todo file and opening it. The Workspace keeps its identity, name, color and saved views.

**Workspace deletion**:
The confirmed removal of a Workspace from the saved catalogue followed by a refreshed Workspace session snapshot. It never removes the referenced Todo file. Deleting the Active workspace enters the Empty state, and failure to reopen a remaining Active workspace enters the Empty state with a warning without undoing the deletion.

**Empty state**:
The state with no active Todo file loaded. It shows the Start screen when no Workspace is saved, and the Recovery screen otherwise.

**Start screen**:
The empty List shown before any Workspace is saved. Its first Todo item creates the Todo file and its Workspace in one operation, at the location named in the footer. An existing Todo file can be opened instead.
_Avoid_: Home, onboarding, welcome screen

**Recovery screen**:
The saved Workspaces beside an explanation of why no Todo file is loaded, with Todo-file location and a retry for an Active workspace whose file cannot open.
_Avoid_: Home

**List**:
The single view of the Active workspace's Todo items, with Quick add above its rows. It shows Todo items only after that Workspace is confirmed as the Active workspace, and gives way to the Recovery screen when its Todo file cannot open.
_Avoid_: Workspace destination, Kanban

**Workspace creation**:
The act of saving a new Workspace after its chosen Todo file has been successfully read and parsed. A successful creation opens and makes that Workspace active.

**Workspace color**:
A fixed-palette color token that distinguishes a Workspace and has appropriate light- and dark-theme representations. The initial palette is blue, green, amber, red, violet, pink, cyan, and orange.

**Workspace switcher**:
The menu at the top of the sidebar, or in the header while the sidebar is collapsed, for viewing saved Workspaces in creation order, choosing the Active workspace, opening or creating a Todo file, editing a Workspace, and removing a saved Workspace after confirmation without opening its Todo file.

**Workspace catalogue**:
The saved collection of Workspaces and the Active workspace reference. If it cannot be read, it is preserved and the app shows an error instead of replacing it.

**Quick add**:
The single-line field above the List that appends a Raw line. It clears only after the write is confirmed, and reports where the new Todo item went when the current view, filters or deferral hide it.

**Quick add panel**:
The floating field opened from any app by a system-wide shortcut or the Dock menu. It appends a Raw line to the Active workspace's Todo file whatever revision the List displays, and keeps unsaved text while hidden.
_Avoid_: Capture window, popup

**Saved view**:
A named, Workspace-specific copy of the Todo-item text search, completion view or Today, and Project, Context, Priority, and Due-date filters, listed under Pinned in the sidebar. Going to it replaces the current filters, keeps date categories relative to the current local date, and retains absent selections so that they produce zero matches. A saved Today view has no Due-date filter.

**Recurring Todo item**:
A Todo item configured to generate one open successor when completed, with its next Due date relative to the recorded Completion date.

**Successor-generated marker**:
A persistent indication that a Todo item has already generated its successor. It prevents another generation when the original is reopened and completed again.
