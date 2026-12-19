//! How the window is composed: the root, the column with the fields, the notice line and the
//! list.

use std::ops::Range;

use gpui_kit::component::input::InputState;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;

use super::{fields, notice, style};
use crate::actions::LIST_CONTEXT;

/// The window's root. It holds focus when nothing inside does, so menu and window actions
/// always reach the window's handlers.
pub fn root(focus: &FocusHandle, cx: &App) -> Stateful<Div> {
    style::window(
        div().id("tuxedo").key_context("Tuxedo").track_focus(focus),
        cx,
    )
}

/// The Query and Quick add fields, the notice line and the list, top to bottom.
pub fn content(
    query: &Entity<InputState>,
    quick_add: &Entity<InputState>,
    notice_text: Option<&str>,
    list: impl IntoElement,
    cx: &App,
) -> impl IntoElement {
    style::column()
        .child(fields::field(query))
        .child(fields::field(quick_add))
        .children(notice::notice(notice_text, cx))
        .child(list)
}

/// The list's frame. It takes keyboard focus; `list_keys` enables the list-only shortcuts,
/// which must be off while a row is edited so typing reaches the editor.
pub fn list(focus: &FocusHandle, list_keys: bool) -> Stateful<Div> {
    div()
        .id("list")
        .track_focus(focus)
        .when(list_keys, |list| list.key_context(LIST_CONTEXT))
        .flex_1()
        .min_h_0()
        .w_full()
}

/// The rows, laid out at a fixed height and rendered only while visible.
pub fn rows(
    count: usize,
    scroll: &UniformListScrollHandle,
    render: impl Fn(Range<usize>, &mut Window, &mut App) -> Vec<AnyElement> + 'static,
) -> impl IntoElement {
    uniform_list("rows", count, render)
        .track_scroll(scroll)
        .size_full()
}
