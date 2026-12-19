//! Every visual decision: sizes, spacing, text styles and the theme colors the views use. The
//! other `ui` modules build structure and take their look from here.

use gpui_kit::base::{h_flex, v_flex};
use gpui_kit::component::ActiveTheme;
use gpui_kit::*;

/// The content column's maximum width.
pub const COLUMN_WIDTH: Pixels = px(720.);
/// Every row has this height, so the list lays rows out without measuring each one.
pub const ROW_HEIGHT: Pixels = px(36.);
/// How much a Completed Todo item's text fades.
const COMPLETED_OPACITY: f32 = 0.5;

/// The window's background, text color and font.
pub fn window(root: Stateful<Div>, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    root.size_full()
        .bg(theme.background)
        .text_color(theme.foreground)
        .font_family(theme.font_family.clone())
}

/// The centered column holding the fields, the notice line and the list.
pub fn column() -> Div {
    v_flex()
        .size_full()
        .max_w(COLUMN_WIDTH)
        .mx_auto()
        .px_6()
        .pt_6()
        .pb_2()
        .gap_3()
}

/// The empty state's centered stack.
pub fn empty_stack() -> Div {
    v_flex()
        .size_full()
        .items_center()
        .justify_center()
        .gap_3()
        .p_6()
}

pub fn title() -> Div {
    div().text_lg()
}

/// Small, subdued text: notices, reasons, empty-list hints.
pub fn quiet(cx: &App) -> Div {
    div().text_sm().text_color(subdued(cx))
}

pub fn notice(cx: &App) -> Div {
    quiet(cx).px_1()
}

pub fn row(id: impl Into<ElementId>) -> Stateful<Div> {
    h_flex()
        .id(id)
        .w_full()
        .h(ROW_HEIGHT)
        .px_2()
        .gap_2()
        .rounded_md()
}

/// The selected row's background; stronger while the list has focus.
pub fn selected(row: Stateful<Div>, list_focused: bool, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    row.bg(if list_focused {
        theme.list_active
    } else {
        theme.list_hover
    })
}

/// A row's description: one line, cut with an ellipsis.
pub fn description(completed: bool) -> Div {
    let text = div()
        .flex_1()
        .min_w_0()
        .overflow_hidden()
        .whitespace_nowrap()
        .text_ellipsis();
    if completed {
        text.opacity(COMPLETED_OPACITY).line_through()
    } else {
        text
    }
}

/// The relative Due date at a row's end; tinted when overdue.
pub fn due(overdue: bool, cx: &App) -> Div {
    let color = if overdue {
        cx.theme().danger
    } else {
        subdued(cx)
    };
    div().flex_none().text_sm().text_color(color)
}

/// Priority, Projects and Contexts inside a row's description.
pub fn subdued(cx: &App) -> Hsla {
    cx.theme().muted_foreground
}

/// The font of the raw todo.txt line while a row is edited.
pub fn mono_font(cx: &App) -> SharedString {
    cx.theme().mono_font_family.clone()
}

/// A refused save's reason inside the editor.
pub fn edit_error(cx: &App) -> Div {
    div().text_xs().text_color(cx.theme().danger)
}
