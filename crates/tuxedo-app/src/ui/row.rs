//! One row of the list: a Todo item read as text, the raw-line editor that replaces it, or the
//! Completed section's header. A row reports clicks as actions; it never changes anything.

use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::{Icon, IconName, Sizable};
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use jiff::civil::Date;
use tuxedo_core::{DueCategory, TodoDate, TodoItem};

use super::style::{self, DueTone};
use crate::actions::{CopyDraft, SelectRow, ToggleCompletedSection, ToggleItem};

/// What a read-only row needs to know.
pub struct RowProps<'a> {
    pub item: &'a TodoItem,
    /// The session revision the row shows. Element ids and actions carry it, so a mouse-down
    /// that spans a reload cannot complete on a replaced row.
    pub revision: u64,
    pub today: TodoDate,
    pub selected: bool,
    pub list_focused: bool,
}

/// Priority in the margin, checkbox, the description with Projects and Contexts inline, and the
/// Due date on the right. Metadata and dates are hidden.
pub fn todo_row(props: RowProps, cx: &App) -> AnyElement {
    let item = props.item;
    let p = style::palette(cx);
    let tag = |color| HighlightStyle {
        color: Some(color),
        ..Default::default()
    };
    let mut text = String::new();
    let mut highlights = Vec::new();
    for word in words(item) {
        let start = text.len();
        match word {
            Word::Text(word) => text.push_str(word),
            Word::Project(name) => {
                text.push_str(name);
                highlights.push((start..text.len(), tag(p.tag)));
            }
            Word::Context(name) => {
                text.push_str(name);
                highlights.push((start..text.len(), tag(p.soft)));
            }
        }
        text.push(' ');
    }
    text.truncate(text.trim_end().len());
    if text.is_empty() {
        // Only Metadata is left: show the core's description rather than an empty row.
        text = item.description.clone();
    }
    if item.completed {
        highlights.clear();
    }
    let due = (!item.completed)
        .then(|| due_label(item, props.today))
        .flatten();
    let revision = props.revision;
    let id = SharedString::from(format!("row-{revision}-{}", item.line_number));
    let mut row = style::row(id, cx);
    if props.selected {
        row = style::selected(row, props.list_focused, cx);
    }
    let description = StyledText::new(text).with_highlights(highlights);
    let (line_number, raw) = (item.line_number, item.raw.clone());
    row.on_click(move |event, window, cx| {
        let select = SelectRow {
            revision,
            line_number,
            raw: raw.clone(),
            edit: event.click_count() == 2,
        };
        window.dispatch_action(Box::new(select), cx);
    })
    .child(style::priority(item.priority, cx).children(item.priority.map(String::from)))
    .child(checkbox(item, revision, cx))
    .child(style::description(item.completed, cx).child(description))
    .children(due.map(|(label, tone)| {
        let icon = match tone {
            DueTone::Overdue | DueTone::Today => Some(IconName::Calendar),
            DueTone::Invalid => Some(IconName::TriangleAlert),
            DueTone::Later => None,
        };
        style::due(tone, cx)
            .children(icon.map(|icon| Icon::new(icon).with_size(style::SMALL_ICON)))
            .child(label)
    }))
    .into_any_element()
}

fn checkbox(item: &TodoItem, revision: u64, cx: &App) -> impl IntoElement {
    let toggle = ToggleItem {
        revision,
        line_number: item.line_number,
        raw: item.raw.clone(),
    };
    let id = SharedString::from(format!("check-{revision}-{}", item.line_number));
    style::checkbox(id, item.completed, cx)
        .on_click(move |_, window, cx| window.dispatch_action(Box::new(toggle.clone()), cx))
        .when(item.completed, |check| {
            check.child(Icon::new(IconName::Check).with_size(style::CHECK_ICON))
        })
}

/// The raw todo.txt line being edited, with the reason a save was refused and the ↵ hint. It
/// is `readonly` while its save runs or the window waits to close, and offers Copy when
/// `detached` from its line.
pub fn editor_row(
    completed: bool,
    line_number: u32,
    input: &Entity<InputState>,
    error: Option<String>,
    readonly: bool,
    detached: bool,
    cx: &App,
) -> AnyElement {
    let field = Input::new(input)
        .appearance(false)
        .readonly(readonly)
        .font_family(style::mono_font(cx))
        .text_size(style::MONO_SIZE);
    let row = style::row(("row", line_number as usize), cx);
    style::editing(row, cx)
        .child(style::priority(None, cx))
        .child(style::checkbox("editing-check", completed, cx))
        .child(div().flex_1().min_w_0().child(field))
        .children(error.map(|error| style::edit_error(cx).child(error)))
        .children(detached.then(|| {
            style::primary_button("copy-edit", cx)
                .child("Copy")
                .on_click(|_, window, cx| window.dispatch_action(Box::new(CopyDraft), cx))
        }))
        .child(style::hint(cx).child("↵"))
        .into_any_element()
}

/// The header of the Completed section.
pub fn completed_header(count: usize, expanded: bool, cx: &App) -> AnyElement {
    let chevron = if expanded {
        IconName::ChevronDown
    } else {
        IconName::ChevronRight
    };
    style::completed_header(cx)
        .on_click(|_, window, cx| window.dispatch_action(Box::new(ToggleCompletedSection), cx))
        .child(Icon::new(chevron).with_size(style::SMALL_ICON))
        .child(format!("Completed ({count})"))
        .into_any_element()
}

/// One visible word of a row.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Word<'a> {
    Text(&'a str),
    Project(&'a str),
    Context(&'a str),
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
        .filter_map(|token| match token.as_bytes() {
            [b'+', _, ..] => Some(Word::Project(token)),
            [b'@', _, ..] => Some(Word::Context(token)),
            _ if is_metadata(token) => None,
            _ => Some(Word::Text(token)),
        })
        .collect()
}

fn is_metadata(token: &str) -> bool {
    token
        .split_once(':')
        .is_some_and(|(key, value)| !key.is_empty() && !value.is_empty() && !value.contains(':'))
}

/// How far ahead a Due date still reads as "in N days" rather than as a date.
const RELATIVE_DAYS: i32 = 13;

/// The Due date as it reads in a row: relative near today ("today", "tomorrow", "in 3 days",
/// "2 days overdue"), as a date further out, and flagged when the value is not a date.
fn due_label(item: &TodoItem, today: TodoDate) -> Option<(String, DueTone)> {
    match item.due_category(today) {
        DueCategory::None => return None,
        DueCategory::Invalid => return Some(("Invalid due".into(), DueTone::Invalid)),
        _ => {}
    }
    let due: Date = item.due_date()?.as_str().parse().ok()?;
    let today: Date = today.as_str().parse().ok()?;
    let days = (due - today).get_days();
    let label = match days {
        0 => "today".to_owned(),
        1 => "tomorrow".to_owned(),
        -1 => "1 day overdue".to_owned(),
        d if d < 0 => format!("{} days overdue", -d),
        d if d <= RELATIVE_DAYS => format!("in {d} days"),
        _ if due.year() == today.year() => due.strftime("%b %-d").to_string(),
        _ => due.strftime("%b %-d, %Y").to_string(),
    };
    let tone = match days {
        0 => DueTone::Today,
        d if d < 0 => DueTone::Overdue,
        _ => DueTone::Later,
    };
    Some((label, tone))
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
                Word::Project("+Mom"),
                Word::Context("@phone"),
                Word::Text("about")
            ]
        );
    }
}
