//! What the list shows: the view and the Query, the rows they let through (with the Completed
//! section), the selection, and the row being edited. Pure logic over the open [`TodoFile`]; no I/O and no rendering.

use tuxedo_core::{Query, TodoDate, TodoFile};

use crate::views::View;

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

/// One line of the list: a Todo item, or the header of the Completed section.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Row {
    /// An index into the open file's items.
    Item(usize),
    /// The collapsible Completed section with its item count.
    Completed { count: usize, expanded: bool },
}

pub struct ListState {
    view: View,
    query_text: String,
    query: Query,
    query_error: Option<String>,
    /// Whether the Completed section is open.
    expanded: bool,
    rows: Vec<Row>,
    today: TodoDate,
    /// Position in `rows`; always an item while there is one.
    selected: usize,
    pub editing: Option<Editing>,
}

impl Default for ListState {
    fn default() -> Self {
        let mut list = Self {
            view: View::default(),
            query_text: String::new(),
            query: Query::default(),
            query_error: None,
            expanded: false,
            rows: Vec::new(),
            today: today(),
            selected: 0,
            editing: None,
        };
        list.set_query("");
        list
    }
}

impl ListState {
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }

    pub fn view(&self) -> &View {
        &self.view
    }

    pub fn selected(&self) -> usize {
        self.selected
    }

    pub fn today(&self) -> TodoDate {
        self.today
    }

    pub fn has_query(&self) -> bool {
        !self.query_text.trim().is_empty()
    }

    /// Whether the list starts with an item, rather than only the Completed section (or
    /// nothing).
    pub fn shows_items(&self) -> bool {
        matches!(self.rows.first(), Some(Row::Item(_)))
    }

    /// Why the typed Query cannot be applied; the list keeps the last valid one meanwhile.
    pub fn query_error(&self) -> Option<&str> {
        self.query_error.as_deref()
    }

    /// Applies the typed Query within the view. The view decides between open and Completed
    /// items, so without its own `is:` condition the Query matches both.
    pub fn set_query(&mut self, text: &str) {
        self.query_text = text.to_owned();
        let parsed = Query::parse(&format!("{text} is:all")).or_else(|_| Query::parse(text));
        match parsed {
            Ok(query) => {
                self.query = query;
                self.query_error = None;
            }
            Err(error) => self.query_error = Some(error.to_string()),
        }
    }

    pub fn set_view(&mut self, view: View) {
        self.view = view;
        self.expanded = false;
        self.selected = 0;
        self.editing = None;
    }

    pub fn toggle_completed(&mut self) {
        self.expanded = !self.expanded;
    }

    /// Refilters after the file, the view, the Query or the date changed. The selection keeps
    /// its position, moved to the nearest item.
    pub fn refresh(&mut self, file: Option<&TodoFile>, today: TodoDate) {
        self.today = today;
        self.rows.clear();
        if let Some(file) = file {
            let (done, open): (Vec<usize>, Vec<usize>) = self
                .query
                .filter(file, today)
                .into_iter()
                .filter(|&index| self.view.includes(&file.items[index], today))
                .partition(|&index| file.items[index].completed);
            if self.view == View::Completed {
                self.rows.extend(done.into_iter().map(Row::Item));
            } else {
                self.rows.extend(open.into_iter().map(Row::Item));
                if !done.is_empty() {
                    let (count, expanded) = (done.len(), self.expanded);
                    self.rows.push(Row::Completed { count, expanded });
                    if expanded {
                        self.rows.extend(done.into_iter().map(Row::Item));
                    }
                }
            }
        }
        self.clamp_selection();
    }

    /// Starts over for another file (or none).
    pub fn reset(&mut self) {
        self.selected = 0;
        self.editing = None;
        self.expanded = false;
    }

    /// Selects the item at `position`; `false` when there is none.
    pub fn select(&mut self, position: usize) -> bool {
        let exists = matches!(self.rows.get(position), Some(Row::Item(_)));
        if exists {
            self.selected = position;
        }
        exists
    }

    /// Moves the selection to the next item up (`-1`) or down (`1`), skipping the Completed
    /// header.
    pub fn step(&mut self, direction: isize) {
        let mut position = self.selected;
        while let Some(next) = position
            .checked_add_signed(direction)
            .filter(|&next| next < self.rows.len())
        {
            if self.select(next) {
                return;
            }
            position = next;
        }
    }

    /// Keeps the selection on an item: the one at its position, else the nearest above, else
    /// the nearest below.
    fn clamp_selection(&mut self) {
        let is_item = |position: usize| matches!(self.rows.get(position), Some(Row::Item(_)));
        let from = self.selected.min(self.rows.len().saturating_sub(1));
        self.selected = (0..=from)
            .rev()
            .find(|&position| is_item(position))
            .or_else(|| (from..self.rows.len()).find(|&position| is_item(position)))
            .unwrap_or(0);
    }

    /// The index into the open file's items of the selected row.
    pub fn selected_item(&self) -> Option<usize> {
        match self.rows.get(self.selected)? {
            Row::Item(index) => Some(*index),
            Row::Completed { .. } => None,
        }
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

    #[test]
    fn a_view_keeps_completed_items_in_a_section_and_the_query_narrows_both() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        std::fs::write(&path, "a +Home\nx b +Home\nc +Work\nx d +Home\n").unwrap();
        let file = read(&path);
        let mut list = ListState::default();
        list.set_view(View::Project("Home".into()));
        list.refresh(Some(&file), list.today());
        let section = |count, expanded| Row::Completed { count, expanded };
        assert_eq!(list.rows(), [Row::Item(0), section(2, false)]);

        list.toggle_completed();
        list.set_query("d");
        list.refresh(Some(&file), list.today());
        assert_eq!(list.rows(), [section(1, true), Row::Item(3)]);
        assert_eq!(list.selected_item(), Some(3));

        list.set_view(View::Completed);
        list.set_query("is:open");
        list.refresh(Some(&file), list.today());
        assert!(list.rows().is_empty());
    }
}
