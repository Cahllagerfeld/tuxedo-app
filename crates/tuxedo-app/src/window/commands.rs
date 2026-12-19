//! The window's writes: complete or reopen, delete, Undo and Quick add. Each targets an item by
//! identity at the session's current revision, and a refusal becomes the notice.

use gpui_kit::*;
use tuxedo_core::{CoreError, TodoLine, TodoSession, TodoWriteRequest};

use super::TodoWindow;
use crate::actions::ToggleItem;
use crate::jobs::Origin;
use crate::list;

impl TodoWindow {
    /// Queues a write; a refusal becomes the notice.
    fn command(
        &mut self,
        origin: Origin,
        cx: &mut Context<Self>,
        prepare: impl FnOnce(&TodoSession) -> Result<TodoWriteRequest, CoreError>,
    ) {
        let result = self
            .document
            .update(cx, |document, cx| document.command(origin, cx, prepare));
        if let Err(message) = result {
            self.set_notice(Some(message), cx);
        }
    }

    fn toggle_complete(&mut self, index: usize, cx: &mut Context<Self>) {
        let today = list::today();
        self.command(Origin::Other, cx, |session| {
            let target = session.target(index).ok_or(CoreError::StaleCommand)?;
            let completed = !session.file().expect("a target needs a file").items[index].completed;
            session.prepare_completion(target, completed, today)
        });
    }

    pub(super) fn toggle_selected(&mut self, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        if let Some(index) = file.and_then(|file| self.list.selected_item(file)) {
            self.toggle_complete(index, cx);
        }
    }

    pub(super) fn toggle_item(&mut self, action: &ToggleItem, cx: &mut Context<Self>) {
        let session = self.document.read(cx).session();
        if action.revision != session.revision() {
            return;
        }
        let file = session.file();
        if let Some(index) =
            file.and_then(|file| list::index_of(file, action.line_number, &action.raw))
        {
            self.toggle_complete(index, cx);
        }
    }

    pub(super) fn delete(&mut self, cx: &mut Context<Self>) {
        let Some(file) = self.document.read(cx).session().file() else {
            return;
        };
        if let Some(index) = self.list.selected_item(file) {
            let origin = Origin::Delete(file.items[index].description.clone());
            self.command(origin, cx, |session| {
                session.prepare_delete(session.target(index).ok_or(CoreError::StaleCommand)?)
            });
        }
    }

    pub(super) fn undo(&mut self, cx: &mut Context<Self>) {
        self.command(Origin::Other, cx, |session| session.prepare_undo());
    }

    pub(super) fn quick_add(&mut self, cx: &mut Context<Self>) {
        let text = self.quick_add_input.read(cx).value().to_string();
        let result = TodoLine::new_item(&text, list::today())
            .map_err(str::to_owned)
            .and_then(|line| {
                self.document.update(cx, |document, cx| {
                    document.command(Origin::QuickAdd(text), cx, |session| {
                        session.prepare_create(line)
                    })
                })
            });
        if let Err(message) = result {
            self.set_notice(Some(message), cx);
        }
    }
}
