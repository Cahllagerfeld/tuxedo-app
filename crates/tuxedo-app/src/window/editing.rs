//! The raw-line editor's draft. A draft that differs from what was loaded ends only with Enter
//! (saved) or Escape (discarded); anything else that would end it keeps the editor open and says
//! so. While its save runs, the editor is read-only.

use gpui_kit::*;
use tuxedo_core::{CoreError, TodoLine};

use super::TodoWindow;
use crate::jobs::Origin;
use crate::list;

const EDITED_LINE_CHANGED: &str = "This Todo item changed on disk. Press Escape to see it.";
pub(super) const DRAFT_HINT: &str = "Press Enter to save or Esc to discard.";
pub(super) const DETACHED: &str = "The file changed elsewhere. Copy your text, then press Esc.";
pub(super) const UNEDITABLE: &str =
    "This line contains tabs or carriage returns; edit it in a text editor.";

impl TodoWindow {
    pub(super) fn typed(&self, cx: &App) -> String {
        self.edit_input.read(cx).value().to_string()
    }

    /// Whether the open draft holds something that is not in the file: typed changes, or a
    /// save that has not settled.
    pub(super) fn draft_is_dirty(&self, cx: &App) -> bool {
        self.list
            .editing
            .as_ref()
            .is_some_and(|editing| editing.saving.is_some() || self.typed(cx) != editing.loaded)
    }

    /// Before something that would end the edit: a dirty draft keeps the editor open and
    /// focused and returns `true`; a clean one just ends.
    pub(super) fn draft_blocks(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.list.editing.is_none() {
            return false;
        }
        if self.draft_is_dirty(cx) {
            window.focus(&self.edit_input.focus_handle(cx), cx);
            self.set_notice(Some(DRAFT_HINT.to_owned()), cx);
            return true;
        }
        self.end_edit(window, cx);
        false
    }

    /// Edits the selected row. With an edit already open, only focuses it: its text, its
    /// pending save and the lock stay as they are. Refused while a file opens.
    pub(super) fn start_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.list.editing.is_some() {
            window.focus(&self.edit_input.focus_handle(cx), cx);
            return;
        }
        if self.document.read(cx).opening() {
            return;
        }
        let Some(file) = self.document.read(cx).session().file() else {
            return;
        };
        let Some(index) = self.list.selected_item(file) else {
            return;
        };
        // The single-line editor would drop these characters, changing the line unasked.
        if file.items[index].raw.contains(['\t', '\r']) {
            self.set_notice(Some(UNEDITABLE.to_owned()), cx);
            return;
        }
        let Some(raw) = self.list.start_edit(file) else {
            return;
        };
        self.edit_input.update(cx, |input, cx| {
            input.set_readonly(false, cx);
            input.set_value(raw, window, cx);
        });
        let loaded = self.typed(cx);
        if let Some(editing) = &mut self.list.editing {
            editing.loaded = loaded;
        }
        window.focus(&self.edit_input.focus_handle(cx), cx);
        self.scroll_to_selection(cx);
    }

    /// With a typed draft that was never submitted, keeps the editor open and focused and says
    /// how to end it; `true` when it did.
    pub(super) fn unsubmitted_draft_blocks(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let unsubmitted =
            self.list.editing.as_ref().is_some_and(|editing| {
                editing.saving.is_none() && self.typed(cx) != editing.loaded
            });
        if unsubmitted {
            window.focus(&self.edit_input.focus_handle(cx), cx);
            self.set_notice(Some(DRAFT_HINT.to_owned()), cx);
        }
        unsubmitted
    }

    /// Closes the editor and returns to the list.
    fn end_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.list.editing = None;
        self.edit_input
            .update(cx, |input, cx| input.set_readonly(false, cx));
        if self.document.read(cx).notice() == Some(DRAFT_HINT) {
            self.set_notice(None, cx);
        }
        let focus = if self.has_file(cx) {
            &self.list_focus
        } else {
            &self.root_focus
        };
        window.focus(focus, cx);
        cx.notify();
    }

    pub(super) fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(editing) = self.list.editing.as_ref() else {
            return;
        };
        if editing.saving.is_some() || self.closing {
            return;
        }
        if editing.detached {
            self.list.editing.as_mut().expect("checked above").error = Some(DETACHED.to_owned());
            cx.notify();
            return;
        }
        let typed = self.typed(cx);
        if typed == editing.loaded {
            self.end_edit(window, cx);
            return;
        }
        let file = self.document.read(cx).session().file();
        let line = match file.and_then(|file| Some((file, self.list.edited_item(file)?))) {
            Some((file, index)) => TodoLine::edit_of(&typed, &file.items[index])
                .map(|line| (index, line))
                .map_err(str::to_owned),
            None => Err(EDITED_LINE_CHANGED.to_owned()),
        };
        self.submissions += 1;
        let id = self.submissions;
        let today = list::today();
        let queued = line.and_then(|(index, line)| {
            self.document.update(cx, |document, cx| {
                document.command(Origin::Edit(id), cx, |session| {
                    let target = session.target(index).ok_or(CoreError::StaleCommand)?;
                    session.prepare_edit(target, line, today)
                })
            })
        });
        if queued.is_ok() {
            self.edit_input
                .update(cx, |input, cx| input.set_readonly(true, cx));
        }
        let editing = self.list.editing.as_mut().expect("checked above");
        editing.saving = queued.is_ok().then_some(id);
        editing.error = queued.err();
        cx.notify();
    }

    /// The save submitted as `id` settled. It touches only the draft it came from: written, the
    /// edit ends; refused, the draft stays with the reason.
    pub(super) fn edit_saved(
        &mut self,
        id: u64,
        written: bool,
        notice: &mut Option<String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(editing) = self.list.editing.as_mut() else {
            return;
        };
        if editing.saving != Some(id) {
            return;
        }
        editing.saving = None;
        if written {
            self.end_edit(window, cx);
        } else {
            editing.error = notice.take();
            self.edit_input
                .update(cx, |input, cx| input.set_readonly(false, cx));
        }
    }

    /// Escape: from the editor it discards the draft (unless its save is running); elsewhere it
    /// returns to the list, unless a draft is open.
    pub(super) fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let in_editor = self.edit_input.focus_handle(cx).is_focused(window);
        if in_editor {
            if self
                .list
                .editing
                .as_ref()
                .is_some_and(|e| e.saving.is_some())
            {
                return;
            }
            self.end_edit(window, cx);
            return;
        }
        if !self.draft_blocks(window, cx) {
            let focus = if self.has_file(cx) {
                &self.list_focus
            } else {
                &self.root_focus
            };
            window.focus(focus, cx);
        }
    }

    /// Another program changed the file: a line with the same number and text may be another
    /// item now, so the selection is forgotten and an open edit is detached from its line.
    pub(super) fn changed_elsewhere(&mut self) {
        self.list.clear_selection();
        if let Some(editing) = &mut self.list.editing {
            editing.detached = true;
        }
    }

    /// Copies the draft that can no longer be saved: a detached edit's, or the one kept when
    /// the file became unreadable.
    pub(super) fn copy_lost_draft(&mut self, cx: &mut Context<Self>) {
        let detached = self.list.editing.as_ref().is_some_and(|e| e.detached);
        let draft = if detached {
            Some(self.typed(cx))
        } else {
            self.lost_draft.clone()
        };
        if let Some(draft) = draft {
            cx.write_to_clipboard(ClipboardItem::new_string(draft));
        }
    }
}
