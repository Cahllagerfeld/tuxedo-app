//! The Workspace switcher (Cmd-P): a palette over the saved Workspaces in sidebar order. Typing
//! filters them by name, Up and Down move the highlight, Enter switches through the same path
//! as a sidebar click, and Escape closes it.

use std::cell::Cell;

use gpui_kit::component::command::{Command, CommandItem, CommandState};
use gpui_kit::component::dialog::Cancel;
use gpui_kit::component::WindowExt as _;
use gpui_kit::*;

use crate::model::SessionModel;

/// Opens the switcher over the window, unless another dialog is open.
pub fn open(session: Entity<SessionModel>, window: &mut Window, cx: &mut App) {
    if window.has_active_dialog(cx) {
        return;
    }
    let switcher = cx.new(|cx| WorkspaceSwitcher {
        session,
        state: cx.new(|cx| CommandState::new(window, cx)),
    });
    let state = switcher.read(cx).state.clone();
    // `open_dialog` focuses the dialog shell; focus the query once, on the first build only.
    let initial_focus = Cell::new(true);
    window.open_dialog(cx, move |dialog, window, cx| {
        if initial_focus.replace(false) {
            state.update(cx, |state, cx| state.focus(window, cx));
        }
        dialog
            .w(px(440.))
            .p_0()
            .close_button(false)
            .child(switcher.clone())
    });
}

struct WorkspaceSwitcher {
    session: Entity<SessionModel>,
    state: Entity<CommandState>,
}

impl Render for WorkspaceSwitcher {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let model = self.session.read(cx);
        let active = model.selected().map(|s| s.workspace.id.clone());
        let workspaces: Vec<_> = model
            .workspaces()
            .iter()
            .map(|w| (w.id.clone(), w.name.clone()))
            .collect();
        let items = workspaces.iter().map(|(id, name)| {
            CommandItem::new()
                .label(name.clone())
                .checked(active.as_ref() == Some(id))
        });
        let session = self.session.clone();
        div()
            // Escape closes at once, also with a query typed (the palette alone would first
            // clear it).
            .capture_action(|_: &Cancel, window, cx| {
                window.close_dialog(cx);
                cx.stop_propagation();
            })
            .child(
                Command::new(&self.state)
                    .items(items)
                    .placeholder("Switch to a Workspace…")
                    .bordered(false)
                    .empty(|_, _, _| div().p_3().text_sm().child("No matching Workspace."))
                    .on_confirm(move |index, window, cx| {
                        window.close_dialog(cx);
                        if let Some((id, _)) = workspaces.get(index.row) {
                            session.update(cx, |model, cx| model.select(id, cx));
                        }
                    }),
            )
    }
}
