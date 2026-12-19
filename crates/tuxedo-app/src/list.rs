//! What the list shows: the Query and the items it lets through, the selection, and the row
//! being edited. Pure logic over the open [`TodoFile`]; no I/O and no rendering.

use tuxedo_core::{Query, TodoDate, TodoFile};

/// The local date today.
pub fn today() -> TodoDate {
    let date = jiff::ZonedDateTime::now().date();
    TodoDate::parse(&date.to_string()).expect("jiff formats civil dates as YYYY-MM-DD")
}

/// The index into `file.items` of the item on `line_number`, while it still reads `raw`. This is
/// how a row is identified across reloads, the same way the core checks a command's target.
pub fn index_of(file: &TodoFile, line_number: u32, raw: &str) -> Option<usize> {
    file.items
        .iter()
        .position(|item| item.line_number == line_number && item.raw == raw)
}

/// The row whose raw line is being edited.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Editing {
    pub line_number: u32,
    /// The line as it was when editing started.
    pub raw: String,
    /// Why the last save was refused.
    pub error: Option<String>,
    /// A save is running; the edit stays open until it lands.
    pub saving: bool,
}

pub struct ListState {
    query: Query,
    query_error: Option<String>,
    /// Indices into the open file's items that the Query shows, in file order.
    visible: Vec<usize>,
    today: TodoDate,
    /// Position in `visible`.
    selected: usize,
    pub editing: Option<Editing>,
}

impl Default for ListState {
    fn default() -> Self {
        Self {
            query: Query::default(),
            query_error: None,
            visible: Vec::new(),
            today: today(),
            selected: 0,
            editing: None,
        }
    }
}

impl ListState {
    pub fn visible(&self) -> &[usize] {
        &self.visible
    }

    pub fn selected(&self) -> usize {
        self.selected
    }

    pub fn today(&self) -> TodoDate {
        self.today
    }

    /// Why the typed Query cannot be applied; the list keeps the last valid one meanwhile.
    pub fn query_error(&self) -> Option<&str> {
        self.query_error.as_deref()
    }

    pub fn set_query(&mut self, text: &str) {
        match Query::parse(text) {
            Ok(query) => {
                self.query = query;
                self.query_error = None;
            }
            Err(error) => self.query_error = Some(error.to_string()),
        }
    }

    /// Refilters after the file, the Query or the date changed. The selection keeps its
    /// position, clamped to the list.
    pub fn refresh(&mut self, file: Option<&TodoFile>, today: TodoDate) {
        self.today = today;
        self.visible = file.map_or_else(Vec::new, |file| self.query.filter(file, today));
        self.selected = self.selected.min(self.visible.len().saturating_sub(1));
    }

    /// Starts over for another file (or none).
    pub fn reset(&mut self) {
        self.selected = 0;
        self.editing = None;
    }

    /// Selects the row at `position`; `false` when there is none.
    pub fn select(&mut self, position: usize) -> bool {
        let exists = position < self.visible.len();
        if exists {
            self.selected = position;
        }
        exists
    }

    /// The index into the open file's items of the selected row.
    pub fn selected_item(&self) -> Option<usize> {
        self.visible.get(self.selected).copied()
    }

    /// Starts editing the selected row and returns its raw line.
    pub fn start_edit(&mut self, file: &TodoFile) -> Option<String> {
        let item = &file.items[self.selected_item()?];
        self.editing = Some(Editing {
            line_number: item.line_number,
            raw: item.raw.clone(),
            error: None,
            saving: false,
        });
        Some(item.raw.clone())
    }

    /// Ends editing without saving, unless a save is running.
    pub fn cancel_edit(&mut self) {
        if self.editing.as_ref().is_some_and(|editing| !editing.saving) {
            self.editing = None;
        }
    }

    /// The index into `file.items` of the edited row, while the file still holds its line
    /// unchanged. `None` once another program changed or removed it.
    pub fn edited_item(&self, file: &TodoFile) -> Option<usize> {
        let editing = self.editing.as_ref()?;
        index_of(file, editing.line_number, &editing.raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tuxedo_core::TodoSession;

    fn read(path: &std::path::Path) -> TodoFile {
        TodoSession::new().prepare_open(path).execute().unwrap()
    }

    #[test]
    fn an_edit_follows_its_line_through_reloads_until_the_line_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        std::fs::write(&path, "a\nb\n").unwrap();
        let mut list = ListState::default();
        let file = read(&path);
        list.refresh(Some(&file), list.today());
        list.select(1);
        assert_eq!(list.start_edit(&file).as_deref(), Some("b"));

        // Another program changes a different line: the edit still has its target.
        std::fs::write(&path, "a changed\nb\nc\n").unwrap();
        let file = read(&path);
        list.refresh(Some(&file), list.today());
        assert_eq!(list.edited_item(&file), Some(1));

        // It changes the edited line itself: the edit stays open but has no target.
        std::fs::write(&path, "a changed\nb!\n").unwrap();
        let file = read(&path);
        list.refresh(Some(&file), list.today());
        assert!(list.editing.is_some());
        assert_eq!(list.edited_item(&file), None);
    }
}
