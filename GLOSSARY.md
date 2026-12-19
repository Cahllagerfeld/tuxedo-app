# Tuxedo

Tuxedo shows and edits one todo.txt file per window.

## Language

**Todo file**:
The plain-text todo.txt file a window shows. It is the source of truth; Tuxedo keeps no copy of its contents.
_Avoid_: Workspace, list, document

**Todo item**:
One parsed line of the Todo file. It is either open or completed.
_Avoid_: Task, todo, row

**Open Todo item**:
A Todo item whose line does not start with `x `.

**Completed Todo item**:
A Todo item whose line starts with `x `, usually followed by its Completion date. It stays in the Todo file.
_Avoid_: Done, archived

**Skipped line**:
A non-blank line that is not a Todo item because a date-shaped token where a date belongs is not a calendar date (such as `2026-02-30`). It is not listed and stays byte-for-byte.

**Priority**:
An `(A)`–`(Z)` at the start of a Todo item, after `x ` and its Completion date on a completed one (`x 2026-12-05 (B) Test`). Completion moves it to `pri:B` metadata.

**Project**:
A `+`-prefixed token in a Todo item, such as `+Garden`. Spelling and case are exact.

**Context**:
An `@`-prefixed token in a Todo item, such as `@phone`. Spelling and case are exact.

**Metadata**:
A `key:value` token in a Todo item, such as `due:2026-05-01`. Tuxedo reads `due:`, `rec:`, `pri:` and the Successor-generated marker; it preserves every other key, including `t:`, untouched.

**Creation date**:
The optional date after the Priority. Quick add gives a line without one today's date.

**Completion date**:
The local date on which a Todo item was completed, right after `x `. Optional when reading.

**Due date**:
The valid date in a Todo item's last `due:` token. Relative to the local today it is overdue, today, or upcoming; a missing or invalid value means no Due date.

**Quick add**:
Appending one todo.txt line, typed into the field at the top, to the end of the Todo file. The line needs a plain description, and a completed one needs a Completion date.

**Line editing**:
Replacing one Todo item's line in place by editing its raw todo.txt text. The line keeps its position and line ending and needs a plain description. A newly completed line needs a Completion date and a completed one keeps its recorded date; a completed line without one may stay without.

**Completion**:
Completing or reopening a Todo item. Completing records today's Completion date and moves the Priority to `pri:` metadata. Reopening removes the Completion date and restores a missing Priority only from a valid `pri:A`–`pri:Z`. Conflicting Priority values, or a result that would not parse back as the same Todo item, refuse the change.

**Recurring Todo item**:
An open Todo item with a supported `rec:` rule (`1d`, `2w`, `1m`, `1y`, …; the last `rec:` token counts). Completing it inserts an open successor right after it, due one interval after the Completion date.

**Successor-generated marker**:
The `tuxedo-generated:1` token added to a Recurring Todo item when its successor is generated. It prevents a second successor if the item is reopened and completed again.

**Deletion**:
Removing a Todo item's line from the Todo file.
_Avoid_: Archive, clear

**Undo**:
Reverting the last Quick add, Line editing, Completion, or Deletion. One step only; opening another Todo file or an External change clears it.

**External change**:
A change to the Todo file made by another program. Tuxedo reloads the list when it sees one.

**Conflict**:
A refused write: before writing, Tuxedo rereads the Todo file, and if what the write depends on changed, it writes nothing and shows the current file.

**Query**:
The text that filters the list: `+project`, `@context`, `pri:A`, `due:overdue|today|upcoming|none`, `is:open|done|all`, search words and quoted phrases (`"buy milk"` matches literally), all ANDed. Several `+project` or `@context` conditions may be required at once; `pri:`, `due:` and `is:` appear at most once. Without an `is:` condition it shows open Todo items.
_Avoid_: Filter, search bar

**Recent files**:
The Todo files opened most recently, listed under File > Open Recent. The most recent one opens on startup. It is the only data the app stores itself.
