//! The empty states: no Todo file open, and nothing matching the Query.

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::*;

use super::style;
use crate::actions::Open;

/// No file is open; `reason` says why the last one could not be read.
pub fn no_file(reason: Option<&str>, cx: &App) -> impl IntoElement {
    style::empty_stack()
        .child(style::title().child("No Todo file open"))
        .children(reason.map(|reason| {
            style::quiet(cx)
                .max_w(style::COLUMN_WIDTH)
                .text_center()
                .child(reason.to_owned())
        }))
        .child(
            Button::new("open")
                .primary()
                .label("Open…")
                .on_click(|_, window, cx| window.dispatch_action(Box::new(Open), cx)),
        )
}

pub fn no_items(cx: &App) -> impl IntoElement {
    style::quiet(cx).p_2().child("No matching Todo items")
}
