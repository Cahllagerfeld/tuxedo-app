//! One row of the list: a Todo item read as text, or the raw-line editor that replaces it.
//! A row reports clicks as actions; it never changes anything itself.

use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::*;
use jiff::civil::Date;
use tuxedo_core::{TodoDate, TodoItem};

use super::style;
use crate::actions::{SelectRow, ToggleItem};

/// What a read-only row needs to know.
pub struct RowProps<'a> {
    pub item: &'a TodoItem,
    /// Position in the list.
    pub position: usize,
    pub today: TodoDate,
    pub selected: bool,
    pub list_focused: bool,
}

/// Checkbox, quiet Priority, the description with Projects and Contexts inline, and the Due date
/// on the right. Metadata and dates are hidden.
pub fn todo_row(props: RowProps, cx: &App) -> AnyElement {
    let RowProps { item, position, .. } = props;
    let subdued = HighlightStyle {
        color: Some(style::subdued(cx)),
        ..Default::default()
    };
    let mut text = String::new();
    let mut highlights = Vec::new();
    if let Some(priority) = item.priority {
        text.push_str(&format!("({priority}) "));
        highlights.push((0..text.len(), subdued));
    }
    for word in words(item) {
        let start = text.len();
        match word {
            Word::Text(word) => text.push_str(word),
            Word::Tag(tag) => {
                text.push_str(tag);
                highlights.push((start..text.len(), subdued));
            }
        }
        text.push(' ');
    }
    text.truncate(text.trim_end().len());
    let due = (!item.completed)
        .then(|| relative_due(item, props.today))
        .flatten();
    let toggle = ToggleItem {
        line_number: item.line_number,
        raw: item.raw.clone(),
    };
    let mut row = style::row(("row", item.line_number as usize));
    if props.selected {
        row = style::selected(row, props.list_focused, cx);
    }
    row.on_click(move |event, window, cx| {
        let edit = event.click_count() == 2;
        window.dispatch_action(Box::new(SelectRow { position, edit }), cx);
    })
    .child(
        Checkbox::new(("check", item.line_number as usize))
            .checked(item.completed)
            .on_click(move |_, window, cx| window.dispatch_action(Box::new(toggle.clone()), cx)),
    )
    .child(
        style::description(item.completed).child(StyledText::new(text).with_highlights(highlights)),
    )
    .children(due.map(|(label, overdue)| style::due(overdue, cx).child(label)))
    .into_any_element()
}

/// The raw todo.txt line being edited, with the reason a save was refused.
pub fn editor_row(
    line_number: u32,
    input: &Entity<InputState>,
    error: Option<String>,
    cx: &App,
) -> AnyElement {
    let error = style::edit_error(cx).children(error.map(SharedString::from));
    style::row(("row", line_number as usize))
        .child(
            Input::new(input)
                .font_family(style::mono_font(cx))
                .suffix(error),
        )
        .into_any_element()
}

/// One visible word of a row.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Word<'a> {
    Text(&'a str),
    /// A `+Project` or `@Context`.
    Tag(&'a str),
}

/// The words after the line's prefix (`x`, Completion date, Priority, Creation date), without
/// `key:value` Metadata, read the way the core parses them.
fn words(item: &TodoItem) -> Vec<Word<'_>> {
    let prefix = [
        item.completed,
        item.completion_date.is_some(),
        item.priority.is_some(),
        item.creation_date.is_some(),
    ];
    item.raw
        .split_whitespace()
        .skip(prefix.iter().filter(|present| **present).count())
        .filter_map(|token| {
            if (token.starts_with('+') || token.starts_with('@')) && token.len() > 1 {
                Some(Word::Tag(token))
            } else if is_metadata(token) {
                None
            } else {
                Some(Word::Text(token))
            }
        })
        .collect()
}

fn is_metadata(token: &str) -> bool {
    token
        .split_once(':')
        .is_some_and(|(key, value)| !key.is_empty() && !value.is_empty() && !value.contains(':'))
}

/// The Due date relative to `today` ("today", "in 3 days", "2 days overdue"), and whether it is
/// overdue. `None` without a valid Due date.
fn relative_due(item: &TodoItem, today: TodoDate) -> Option<(String, bool)> {
    let due: Date = item.due_date()?.as_str().parse().ok()?;
    let today: Date = today.as_str().parse().ok()?;
    let days = (due - today).get_days();
    let text = match days {
        0 => "today".to_owned(),
        1 => "tomorrow".to_owned(),
        -1 => "1 day overdue".to_owned(),
        d if d > 1 => format!("in {d} days"),
        d => format!("{} days overdue", -d),
    };
    Some((text, days < 0))
}

#[cfg(test)]
mod tests {
    use super::{words, Word};

    #[test]
    fn a_row_hides_the_prefix_and_metadata_but_keeps_tags_inline() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        let line = "x 2026-12-01 (B) 2026-11-30 Call +Mom @phone due:2026-12-02 about pri:A\n";
        std::fs::write(&path, line).unwrap();
        let file = tuxedo_core::TodoSession::new()
            .prepare_open(&path)
            .execute()
            .unwrap();
        assert_eq!(
            words(&file.items[0]),
            [
                Word::Text("Call"),
                Word::Tag("+Mom"),
                Word::Tag("@phone"),
                Word::Text("about")
            ]
        );
    }
}
