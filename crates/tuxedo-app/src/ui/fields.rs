//! The text fields: the search field (the Query), the "New item…" row (Quick add), and the
//! raw-line editor's state.

use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::{Icon, IconName, Sizable};
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;

use super::style;

pub fn query_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx).placeholder("Search")
}

pub fn quick_add_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx).placeholder("New item…")
}

pub fn editor_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx)
}

/// The search field at the top right of the sheet; `invalid` while its Query cannot apply.
pub fn search(
    state: &Entity<InputState>,
    invalid: bool,
    window: &Window,
    cx: &App,
) -> impl IntoElement {
    let focused = state.focus_handle(cx).is_focused(window);
    let empty = state.read(cx).value().is_empty();
    style::search(focused, invalid, cx)
        .child(Icon::new(IconName::Search).with_size(style::NAV_ICON))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(Input::new(state).appearance(false)),
        )
        .when(empty && !focused, |field| {
            field.child(style::hint(cx).child("⌘F"))
        })
}

/// The "New item…" row under the title; `readonly` while the window waits to close.
pub fn add_row(
    state: &Entity<InputState>,
    readonly: bool,
    window: &Window,
    cx: &App,
) -> impl IntoElement {
    let focused = state.focus_handle(cx).is_focused(window);
    let empty = state.read(cx).value().is_empty();
    style::add_row(focused, cx)
        .child(
            Icon::new(IconName::Plus)
                .with_size(style::NAV_ICON)
                .text_color(style::palette(cx).accent),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(Input::new(state).appearance(false).readonly(readonly)),
        )
        .when(empty && !focused, |row| {
            row.child(style::hint(cx).child("⌘N"))
        })
}
