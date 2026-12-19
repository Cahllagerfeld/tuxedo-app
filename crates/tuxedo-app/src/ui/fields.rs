//! The text fields: the Query, Quick add, and the raw-line editor's state.

use gpui_kit::component::input::{Input, InputState};
use gpui_kit::*;

pub fn query_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx)
        .placeholder("Query: +project @context pri:A due:today is:done words")
}

pub fn quick_add_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx).placeholder("Add a Todo item…")
}

pub fn editor_state(window: &mut Window, cx: &mut Context<InputState>) -> InputState {
    InputState::new(window, cx)
}

pub fn field(state: &Entity<InputState>) -> Input {
    Input::new(state)
}
