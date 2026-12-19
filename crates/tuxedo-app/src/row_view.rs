//! How one row of the list looks: a Todo item as text, or the raw-line editor that replaces it.
//! Only rendering lives here; the window supplies the handlers.

use gpui_kit::base::h_flex;
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::ActiveTheme;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use tuxedo_core::{TodoDate, TodoItem};

use crate::row::{self, Word};

/// Every row has this height, so the list can lay rows out without measuring each one.
pub const ROW_HEIGHT: Pixels = px(36.);

/// How the row relates to the selection.
#[derive(Clone, Copy)]
pub struct RowState {
    pub selected: bool,
    pub list_focused: bool,
}

fn row_frame(line_number: u32) -> Stateful<Div> {
    h_flex()
        .id(("row", line_number as usize))
        .w_full()
        .h(ROW_HEIGHT)
        .px_2()
        .gap_2()
        .rounded_md()
}

/// A Todo item as a row: checkbox, quiet Priority, description with Projects and Contexts
/// inline, and the Due date on the right. `on_toggle` completes or reopens it.
pub fn todo_row(
    item: &TodoItem,
    today: TodoDate,
    state: RowState,
    on_toggle: impl Fn(&bool, &mut Window, &mut App) + 'static,
    cx: &App,
) -> Stateful<Div> {
    let theme = cx.theme();
    let subdued = HighlightStyle {
        color: Some(theme.muted_foreground),
        ..Default::default()
    };
    let mut text = String::new();
    let mut highlights = Vec::new();
    if let Some(priority) = item.priority {
        text.push_str(&format!("({priority}) "));
        highlights.push((0..text.len(), subdued));
    }
    for word in row::words(item) {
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
        .then(|| row::relative_due(item, today))
        .flatten();
    row_frame(item.line_number)
        .when(state.selected, |row| {
            row.bg(if state.list_focused {
                theme.list_active
            } else {
                theme.list_hover
            })
        })
        .child(
            Checkbox::new(("check", item.line_number as usize))
                .checked(item.completed)
                .on_click(on_toggle),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .when(item.completed, |text| text.opacity(0.5).line_through())
                .child(StyledText::new(text).with_highlights(highlights)),
        )
        .children(due.map(|(label, overdue)| {
            div()
                .flex_none()
                .text_sm()
                .text_color(if overdue {
                    theme.danger
                } else {
                    theme.muted_foreground
                })
                .child(label)
        }))
}

/// The raw todo.txt line being edited, with the reason a save was refused.
pub fn editor_row(
    line_number: u32,
    input: &Entity<InputState>,
    error: Option<String>,
    cx: &App,
) -> Stateful<Div> {
    let theme = cx.theme();
    row_frame(line_number).child(
        Input::new(input)
            .font_family(theme.mono_font_family.clone())
            .suffix(
                div()
                    .text_xs()
                    .text_color(theme.danger)
                    .children(error.map(SharedString::from)),
            ),
    )
}
