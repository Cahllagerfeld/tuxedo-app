//! How list rows look: the row frame, selection and editing states, the Priority margin, the
//! checkbox, the description, Due dates and the Completed section header.

use gpui_kit::base::h_flex;

use super::*;

pub fn row(id: impl Into<ElementId>, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    h_flex()
        .id(id)
        .w_full()
        .h(ROW_HEIGHT)
        .pl(px(4.))
        .pr(px(13.))
        .gap(px(10.))
        .rounded(px(8.))
        .border_1()
        .border_color(transparent_black())
        .text_size(ROW_TEXT)
        .hover(move |style| style.bg(p.hover))
}

/// The selected row: the selection fill, with the focus ring while the list has focus.
pub fn selected(row: Stateful<Div>, list_focused: bool, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let row = row.bg(p.selection);
    if list_focused {
        row.border_color(p.focus)
    } else {
        row
    }
}

/// The row being edited.
pub fn editing(row: Stateful<Div>, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    row.bg(p.paper).border_color(p.focus)
}

/// The margin column a row's Priority letter hangs in.
pub fn priority(letter: Option<char>, cx: &App) -> Div {
    let p = palette(cx);
    let color = match letter {
        Some('A') => p.late,
        Some('B') => p.gold,
        _ => p.soft,
    };
    div()
        .flex_none()
        .w(PRIORITY_COLUMN)
        .text_right()
        .text_size(SMALL_TEXT)
        .font_weight(FontWeight(650.))
        .text_color(color)
}

/// The checkbox square; filled with the accent once completed.
pub fn checkbox(id: impl Into<ElementId>, completed: bool, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let check = h_flex()
        .id(id)
        .flex_none()
        .size(CHECKBOX)
        .justify_center()
        .rounded(px(5.))
        .border(px(1.5));
    if completed {
        check
            .bg(p.accent)
            .border_color(p.accent)
            .text_color(p.paper)
    } else {
        check
            .border_color(p.check_box)
            .hover(move |style| style.border_color(p.accent))
    }
}

pub const CHECK_ICON: Pixels = px(12.);
pub const SMALL_ICON: Pixels = px(14.);
pub const NAV_ICON: Pixels = px(16.);

/// A row's description: one line, cut with an ellipsis; dimmed and struck once completed.
pub fn description(completed: bool, cx: &App) -> Div {
    let text = div()
        .flex_1()
        .min_w_0()
        .overflow_hidden()
        .whitespace_nowrap()
        .text_ellipsis();
    if completed {
        text.text_color(palette(cx).soft).line_through()
    } else {
        text
    }
}

/// How a Due date reads.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DueTone {
    Overdue,
    Today,
    Later,
    Invalid,
}

pub fn due(tone: DueTone, cx: &App) -> Div {
    let p = palette(cx);
    let (color, weight) = match tone {
        DueTone::Overdue => (p.late, FontWeight::MEDIUM),
        DueTone::Today => (p.accent, FontWeight::SEMIBOLD),
        DueTone::Later => (p.soft, FontWeight::NORMAL),
        DueTone::Invalid => (p.gold, FontWeight::NORMAL),
    };
    h_flex()
        .flex_none()
        .gap(px(5.))
        .text_size(DETAIL_TEXT)
        .text_color(color)
        .font_weight(weight)
}

/// The raw todo.txt line in the editor.
pub fn mono_font(cx: &App) -> SharedString {
    cx.theme().mono_font_family.clone()
}

pub const MONO_SIZE: Pixels = DETAIL_TEXT;

/// A refused save's reason inside the editor.
pub fn edit_error(cx: &App) -> Div {
    div()
        .flex_none()
        .text_size(SMALL_TEXT)
        .text_color(palette(cx).late)
}

/// The Completed section header, with a rule above it.
pub fn completed_header(cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    h_flex()
        .id("completed")
        .h(ROW_HEIGHT)
        .w_full()
        .mt_px()
        .px(px(6.))
        .gap_2()
        .border_t_1()
        .border_color(p.rule)
        .text_size(SIDEBAR_TEXT)
        .font_weight(FontWeight(560.))
        .text_color(p.muted)
}
