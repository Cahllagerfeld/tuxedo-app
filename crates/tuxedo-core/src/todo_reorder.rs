//! Todo-item reordering, with the rules of `reorderTodo` in
//! `packages/backend/src/todo-operations.ts`: the displayed Todo items move among their own
//! physical-line positions. Hidden Todo items, blank lines, Skipped lines, and each position's
//! line ending (and the file's BOM) stay in place.
//!
//! One row moves at a time: [`WorkspaceSession::prepare_reorder`] takes the moved item, the
//! displayed items' lines in display order, and the displayed position it moves to. Like
//! Electron's, the command is refused as a conflict when the file differs in any way from the
//! confirmed contents it was prepared against.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::todo_write::ending_str;
use crate::{CoreError, TodoFile, TodoTarget, TodoWriteRequest, WorkspaceSession};

const INVALID_POSITION: &str = "Invalid Todo item position.";

/// A prepared reordering, checked against the file in [`crate::TodoWriteRequest::execute`].
#[derive(Debug, Clone)]
pub(crate) struct ReorderChange {
    /// The confirmed file contents the order was read from.
    pub(crate) expected: String,
    /// The displayed Todo items' physical lines in their new display order.
    order: Vec<u32>,
}

impl ReorderChange {
    /// The file with the displayed Todo items written in their new order.
    pub(crate) fn plan(&self, file: &TodoFile) -> Result<String, &'static str> {
        reorder_lines(file, &self.order)
    }
}

/// `file`'s source with the Todo items of `order` (physical lines, in their new order) written
/// into those lines' positions in file order. Every other line, each line ending, and the file's
/// BOM stay where they are; line text (any U+FEFF in it included) moves as is.
fn reorder_lines(file: &TodoFile, order: &[u32]) -> Result<String, &'static str> {
    let items: HashSet<u32> = file.items.iter().map(|item| item.line_number).collect();
    let mut positions = order.to_vec();
    positions.sort_unstable();
    positions.dedup();
    if positions.len() != order.len() || order.iter().any(|line| !items.contains(line)) {
        return Err(INVALID_POSITION);
    }
    let text = |line: u32| file.lines[line as usize - 1].text.as_str();
    let moved: HashMap<u32, u32> = positions
        .iter()
        .copied()
        .zip(order.iter().copied())
        .collect();
    let mut out = String::with_capacity(file.source.len());
    out.push_str(file.bom());
    for line in &file.lines {
        let from = moved
            .get(&line.line_number)
            .copied()
            .unwrap_or(line.line_number);
        out.push_str(text(from));
        out.push_str(ending_str(line.ending));
    }
    Ok(out)
}

impl WorkspaceSession {
    /// Foreground step: moves the displayed Todo item `moved` to displayed position `to` among
    /// `displayed`, the displayed Todo items' physical lines in display order. Refuses a target
    /// from another Workspace or an older revision as [`CoreError::StaleCommand`], and a target
    /// or order that does not match the confirmed file (including no move at all) as
    /// [`CoreError::InvalidCommand`]. Performs no I/O.
    pub fn prepare_reorder(
        &self,
        catalogue_path: &Path,
        moved: &TodoTarget,
        displayed: &[u32],
        to: usize,
    ) -> Result<TodoWriteRequest, CoreError> {
        let invalid = || CoreError::InvalidCommand {
            message: INVALID_POSITION.to_owned(),
        };
        self.prepare_reorder_write(
            catalogue_path,
            &moved.workspace_id,
            moved.revision,
            |file| {
                let item = file
                    .items
                    .iter()
                    .find(|item| item.line_number == moved.line_number)
                    .filter(|item| item.raw == moved.expected_raw);
                let from = displayed.iter().position(|&line| line == moved.line_number);
                let lines: HashSet<u32> = file.items.iter().map(|item| item.line_number).collect();
                let unique: HashSet<&u32> = displayed.iter().collect();
                let (Some(_), Some(from)) = (item, from) else {
                    return Err(invalid());
                };
                if from == to
                    || to >= displayed.len()
                    || unique.len() != displayed.len()
                    || !displayed.iter().all(|line| lines.contains(line))
                {
                    return Err(invalid());
                }
                let mut order = displayed.to_vec();
                let line = order.remove(from);
                order.insert(to, line);
                Ok(ReorderChange {
                    expected: file.source.clone(),
                    order,
                })
            },
        )
    }
}
