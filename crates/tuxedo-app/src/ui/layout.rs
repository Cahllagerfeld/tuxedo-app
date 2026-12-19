//! How the window is composed: the frame with the sidebar, and the inset sheet with the heading
//! (title and search), the "New item…" row, the list and the notice line.

use std::ops::Range;

use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;

use super::{notice, style};
use crate::actions::LIST_CONTEXT;

/// The window's root (the frame). It holds focus when nothing inside does, so menu and window
/// actions always reach the window's handlers.
pub fn root(focus: &FocusHandle, cx: &App) -> Stateful<Div> {
    style::window(
        div().id("tuxedo").key_context("Tuxedo").track_focus(focus),
        cx,
    )
}

/// The sheet: `heading` and `add_row` (when a file is open) above `body`, the notice line
/// below.
pub fn sheet(
    heading: Option<AnyElement>,
    add_row: Option<AnyElement>,
    body: impl IntoElement,
    notice_text: Option<&str>,
    cx: &App,
) -> impl IntoElement {
    style::sheet(cx)
        .children(heading)
        .children(add_row)
        .child(body)
        .children(notice::notice(notice_text, cx))
}

/// The view's title with the search field at the right.
pub fn heading(title: String, search: impl IntoElement) -> AnyElement {
    style::heading()
        .child(style::title().child(title))
        .child(search)
        .into_any_element()
}

/// The list's frame. It takes keyboard focus; `list_keys` enables the list-only shortcuts,
/// which must be off while a row is edited so typing reaches the editor.
pub fn list(focus: &FocusHandle, list_keys: bool) -> Stateful<Div> {
    style::list_area()
        .id("list")
        .track_focus(focus)
        .when(list_keys, |list| list.key_context(LIST_CONTEXT))
}

/// The rows, laid out at a fixed height and rendered only while visible.
pub fn rows(
    count: usize,
    scroll: &UniformListScrollHandle,
    render: impl Fn(Range<usize>, &mut Window, &mut App) -> Vec<AnyElement> + 'static,
) -> impl IntoElement {
    uniform_list("rows", count, render)
        .track_scroll(scroll)
        .flex_1()
        .min_h_0()
        .w_full()
}
