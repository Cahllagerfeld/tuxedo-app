//! Closing the window (and so quitting): new writes are refused, submitted writes and the
//! Recent files save settle first, and a failure keeps the window open to show it.

use std::time::{Duration, Instant};

use gpui_kit::*;

use super::TodoWindow;

/// How long closing waits for writes before giving up and staying open.
const DEADLINE: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(50);

impl TodoWindow {
    /// The window's close button: closes at once when nothing is pending, never over a typed
    /// draft.
    pub(super) fn should_close(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.may_close {
            return true;
        }
        if self.unsubmitted_draft_blocks(window, cx) {
            return false;
        }
        if !self.closing && !self.document.read(cx).busy() {
            return true;
        }
        self.request_close(window, cx);
        false
    }

    /// Closes the window (and so quits) once every submitted write has settled. A typed draft
    /// that was never submitted keeps it open until Enter or Escape.
    pub(super) fn request_close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.closing || self.unsubmitted_draft_blocks(window, cx) {
            return;
        }
        (self.closing, self.close_failed) = (true, false);
        // Nothing typed now could be saved before the window closes.
        self.set_fields_readonly(true, cx);
        self.document
            .update(cx, |document, _| document.set_closing(true));
        cx.spawn_in(window, async move |this, cx| {
            let started = Instant::now();
            loop {
                let busy = this
                    .update(cx, |this, cx| this.document.read(cx).busy())
                    .unwrap_or(false);
                if !busy || started.elapsed() > DEADLINE {
                    break;
                }
                cx.background_executor().timer(POLL).await;
            }
            this.update_in(cx, |this, window, cx| this.finish_close(window, cx))
                .ok();
        })
        .detach();
    }

    fn finish_close(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.closing = false;
        let busy = self.document.read(cx).busy();
        if busy || self.close_failed {
            self.set_fields_readonly(false, cx);
            self.document
                .update(cx, |document, _| document.set_closing(false));
            if busy {
                let notice = "Still saving. Close again to keep waiting.".to_owned();
                self.set_notice(Some(notice), cx);
            }
            return;
        }
        self.may_close = true;
        window.remove_window();
    }

    /// Locks (or unlocks) the editor and Quick add while the window waits to close. The editor
    /// stays locked while its own save runs.
    fn set_fields_readonly(&mut self, readonly: bool, cx: &mut Context<Self>) {
        let saving = self
            .list
            .editing
            .as_ref()
            .is_some_and(|e| e.saving.is_some());
        self.edit_input
            .update(cx, |input, cx| input.set_readonly(readonly || saving, cx));
        self.quick_add_input
            .update(cx, |input, cx| input.set_readonly(readonly, cx));
        cx.notify();
    }
}
