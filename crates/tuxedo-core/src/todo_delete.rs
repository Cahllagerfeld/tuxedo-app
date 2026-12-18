//! Todo item deletion with parity to `packages/backend/src/delete-todo.ts`: a set of physical
//! lines is removed in one write, each with its own line ending, and every other byte stays.
//! A leading BOM is the file's, so it stays even when line 1 (or every line) is deleted. As in
//! TS, deleting an unterminated final line leaves the previous line's ending in place.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::todo_write::ending_str;
use crate::{parse_todo_text, CoreError, TodoFile, TodoTarget, TodoWriteRequest, WorkspaceSession};

/// The file's source without the physical lines `line_numbers`.
pub(crate) fn delete_lines(file: &TodoFile, line_numbers: &[u32]) -> String {
    let mut out = String::with_capacity(file.source.len());
    out.push_str(file.bom());
    for line in &file.lines {
        if !line_numbers.contains(&line.line_number) {
            out.push_str(&line.text);
            out.push_str(ending_str(line.ending));
        }
    }
    out
}

/// Whether `raw` is exactly one Todo item's line, as a displayed item's raw text always is.
fn is_item_line(raw: &str) -> bool {
    let parsed = parse_todo_text(PathBuf::new(), raw);
    parsed.items.len() == 1 && parsed.skipped.is_empty() && !raw.contains('\n')
}

impl WorkspaceSession {
    /// Foreground step for deleting `targets`, one write and one Undo step for the whole set.
    /// Refuses targets from another Workspace or an older revision as
    /// [`CoreError::StaleCommand`], and an empty set, a repeated line, or a target that is not
    /// one Todo item's line as [`CoreError::InvalidCommand`]. Performs no I/O; the background
    /// step refuses the whole set as a conflict when any target's line changed on disk.
    pub fn prepare_delete(
        &self,
        catalogue_path: &Path,
        targets: &[TodoTarget],
    ) -> Result<TodoWriteRequest, CoreError> {
        let invalid = || CoreError::InvalidCommand {
            message: "Invalid Todo item target.".to_owned(),
        };
        let first = targets.first().ok_or_else(invalid)?;
        if targets
            .iter()
            .any(|t| t.workspace_id != first.workspace_id || t.revision != first.revision)
        {
            return Err(CoreError::StaleCommand);
        }
        let mut lines = HashSet::new();
        if !targets
            .iter()
            .all(|t| lines.insert(t.line_number) && is_item_line(&t.expected_raw))
        {
            return Err(invalid());
        }
        self.prepare_delete_write(
            catalogue_path,
            &first.workspace_id,
            first.revision,
            targets.to_vec(),
        )
    }
}
