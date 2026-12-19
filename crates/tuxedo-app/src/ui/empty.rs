//! The empty states inside the sheet.

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::*;

use super::style;
use crate::actions::{ClearSearch, CopyDraft, Open};

/// Why the sheet has nothing to list.
pub enum Empty<'a> {
    /// No file is open; `reason` says why the last one could not be read.
    NoFile { reason: Option<&'a str> },
    /// The file holds no Todo items.
    NoItems,
    /// The view has nothing open.
    CaughtUp,
    /// The Completed view has nothing.
    NothingCompleted,
    /// The Query matches nothing in the view.
    NoMatches,
}

pub fn empty(state: Empty, cx: &App) -> Div {
    let frame = style::empty_state(cx);
    match state {
        Empty::NoFile { reason } => frame
            .child(style::empty_title(cx).child(if reason.is_some() {
                "Can't read the Todo file"
            } else {
                "Open a todo.txt file"
            }))
            .children(reason.map(|reason| style::empty_reason().child(reason.to_owned())))
            .child(
                style::primary_button("open", cx)
                    .child("Open…")
                    .on_click(|_, window, cx| window.dispatch_action(Box::new(Open), cx)),
            ),
        Empty::NoItems => frame.child("Add your first item above."),
        Empty::CaughtUp => frame.child("All caught up."),
        Empty::NothingCompleted => frame.child("Nothing completed yet."),
        Empty::NoMatches => frame.child("No matches").child(
            Button::new("clear-search")
                .ghost()
                .label("Clear search")
                .on_click(|_, window, cx| window.dispatch_action(Box::new(ClearSearch), cx)),
        ),
    }
}

/// The edit that was open when the file became unreadable, so it can still be copied.
pub fn lost_draft(draft: &str, cx: &App) -> impl IntoElement {
    style::lost_draft(cx)
        .child("Your unsaved edit:")
        .child(style::lost_draft_text(cx).child(draft.to_owned()))
        .child(
            style::primary_button("copy-draft", cx)
                .child("Copy")
                .on_click(|_, window, cx| window.dispatch_action(Box::new(CopyDraft), cx)),
        )
}
