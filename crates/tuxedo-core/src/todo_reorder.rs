//! Todo-item reordering, with the rules of `reorderTodo` in
//! `packages/backend/src/todo-operations.ts`: the displayed Todo items move among their own
//! physical-line positions. Hidden Todo items, blank lines, Skipped lines, and each position's
//! line ending (and a leading BOM) stay in place.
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
const BOM: char = '\u{feff}';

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
/// into those lines' positions in file order; every other line, each line ending, and a leading
/// BOM stay where they are.
fn reorder_lines(file: &TodoFile, order: &[u32]) -> Result<String, &'static str> {
    // One BOM at the start of the file belongs to the file, not to line 1's Todo item.
    let bom = file.has_bom();
    fn without(bom: bool, line: u32, raw: &str) -> &str {
        match bom && line == 1 {
            true => &raw[BOM.len_utf8()..],
            false => raw,
        }
    }
    let text = |line: u32, raw| without(bom, line, raw);
    let items: HashMap<u32, &str> = file
        .items
        .iter()
        .map(|item| (item.line_number, text(item.line_number, &item.raw)))
        .collect();
    let mut positions = order.to_vec();
    positions.sort_unstable();
    positions.dedup();
    if positions.len() != order.len() || order.iter().any(|line| !items.contains_key(line)) {
        return Err(INVALID_POSITION);
    }
    let moved: HashMap<u32, &str> = positions
        .iter()
        .zip(order)
        .map(|(&position, line)| (position, items[line]))
        .collect();
    let mut out = String::with_capacity(file.source.len());
    if bom {
        out.push(BOM);
    }
    for line in &file.lines {
        let kept = || text(line.line_number, &line.text);
        out.push_str(moved.get(&line.line_number).copied().unwrap_or_else(kept));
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
