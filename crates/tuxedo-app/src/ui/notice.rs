//! The notice line at the bottom of the sheet: one quiet message (an invalid Query, a Conflict,
//! a reload, an Undo hint, an error).

use gpui_kit::*;

use super::style;

pub fn notice(text: Option<&str>, cx: &App) -> Option<impl IntoElement> {
    text.map(|text| style::notice(cx).child(text.to_owned()))
}
