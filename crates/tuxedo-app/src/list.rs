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

/// The row whose raw line is being edited: its draft ends only with Enter (saved) or Escape.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Editing {
    pub line_number: u32,
    /// The line as it was when editing started.
    pub raw: String,
    /// The text the editor showed when editing started; saving it unchanged writes nothing.
    pub loaded: String,
    /// Why the last save was refused.
    pub error: Option<String>,
    /// The running save's submission number. The editor is read-only until it settles.
    pub saving: Option<u64>,
    /// The file changed elsewhere while editing: the line can no longer be identified safely,
    /// so the draft can only be copied or discarded.
    pub detached: bool,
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
    /// The selected item by identity (line number and raw line), so a reload never moves the
    /// selection onto another item.
    selected: Option<(u32, String)>,
    /// Where the selected item is in `rows`.
    position: Option<usize>,
    /// The next refresh selects the first item (a new file or view).
    select_first: bool,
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
            selected: None,
            position: None,
            select_first: true,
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

    /// Where the selected item is in the rows.
    pub fn selected(&self) -> Option<usize> {
        self.position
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

    /// Shows `view`. The caller ends any edit first.
    pub fn set_view(&mut self, view: View) {
        self.view = view;
        self.expanded = false;
        self.select_first = true;
    }

    pub fn toggle_completed(&mut self) {
        self.expanded = !self.expanded;
    }

    /// Refilters after the file, the view, the Query or the date changed. The selection stays on
    /// its item, or is cleared when the item is gone or filtered out.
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
        if std::mem::take(&mut self.select_first) {
            self.position = None;
            self.step(1, file);
        } else {
            self.locate(file);
        }
    }

    /// Starts over for another file (or none): the Inbox, no Query, no selection, no edit.
    pub fn reset(&mut self) {
        self.view = View::Inbox;
        self.set_query("");
        self.expanded = false;
        self.selected = None;
        self.select_first = true;
        self.editing = None;
    }

    /// Forgets the selection, as after another program changed the file: a line with the same
    /// number and text may be another item.
    pub fn clear_selection(&mut self) {
        self.selected = None;
        self.position = None;
    }

    /// Finds the selected item's row again, or clears the selection.
    fn locate(&mut self, file: Option<&TodoFile>) {
        let index = file
            .zip(self.selected.as_ref())
            .and_then(|(file, (line, raw))| index_of(file, *line, raw));
        self.position =
            index.and_then(|index| self.rows.iter().position(|row| *row == Row::Item(index)));
        if self.position.is_none() {
            self.selected = None;
        }
    }

    /// Selects the item at `position`; `false` when there is none.
    pub fn select(&mut self, position: usize, file: Option<&TodoFile>) -> bool {
        let item = match (self.rows.get(position), file) {
            (Some(Row::Item(index)), Some(file)) => file.items.get(*index),
            _ => None,
        };
        if let Some(item) = item {
            self.selected = Some((item.line_number, item.raw.clone()));
            self.position = Some(position);
        }
        item.is_some()
    }

    /// Selects the item on `line_number` while it still reads `raw` and the list shows it.
    pub fn select_line(&mut self, line_number: u32, raw: &str, file: Option<&TodoFile>) -> bool {
        let index = file.and_then(|file| index_of(file, line_number, raw));
        let position =
            index.and_then(|index| self.rows.iter().position(|row| *row == Row::Item(index)));
        position.is_some_and(|position| self.select(position, file))
    }

    /// Moves the selection to the next item up (`-1`) or down (`1`), skipping the Completed
    /// header. Without a selection, selects the first item.
    pub fn step(&mut self, direction: isize, file: Option<&TodoFile>) {
        let Some(mut position) = self.position else {
            let first = (0..self.rows.len()).find(|&position| self.select(position, file));
            if first.is_none() {
                self.selected = None;
            }
            return;
        };
        while let Some(next) = position
            .checked_add_signed(direction)
            .filter(|&next| next < self.rows.len())
        {
            if self.select(next, file) {
                return;
            }
            position = next;
        }
    }

    /// The index into `file.items` of the selected item, while the list shows it unchanged.
    pub fn selected_item(&self, file: &TodoFile) -> Option<usize> {
        let (line, raw) = self.selected.as_ref()?;
        let index = index_of(file, *line, raw)?;
        self.rows.contains(&Row::Item(index)).then_some(index)
    }

    /// Starts editing the selected row and returns its raw line.
    pub fn start_edit(&mut self, file: &TodoFile) -> Option<String> {
        let item = &file.items[self.selected_item(file)?];
        self.editing = Some(Editing {
            line_number: item.line_number,
            raw: item.raw.clone(),
            loaded: item.raw.clone(),
            error: None,
            saving: None,
            detached: false,
        });
        Some(item.raw.clone())
    }

    /// The index into `file.items` of the edited row, while the file still holds its line
    /// unchanged. `None` once another program changed or removed it.
    pub fn edited_item(&self, file: &TodoFile) -> Option<usize> {
        let editing = self.editing.as_ref().filter(|editing| !editing.detached)?;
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
        list.select(1, Some(&file));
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
        // The selected item ("a") is filtered out: nothing is selected rather than another item.
        assert_eq!(list.selected_item(&file), None);

        list.set_view(View::Completed);
        list.set_query("is:open");
        list.refresh(Some(&file), list.today());
        assert!(list.rows().is_empty());
    }
}
