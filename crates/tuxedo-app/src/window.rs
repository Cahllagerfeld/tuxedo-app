//! The Tuxedo window. It owns the [`Document`], the [`ListState`] and the text fields, routes
//! actions and field events to them, and hands the views what they render. Editing, writes and
//! closing live in the submodules.

use std::path::PathBuf;
use std::time::Duration;

pub use app_actions::bind_app_actions;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;

use crate::actions::SelectRow;
use crate::document::{Document, DocumentEvent, Options};
use crate::jobs::{Origin, WriteDone};
use crate::list::{self, ListState};
use crate::recent::RecentFiles;
use crate::ui::{fields, style};
use crate::views::View;

/// How often the window checks whether the date changed (midnight, or a wake from sleep).
const DATE_CHECK: Duration = Duration::from_secs(60);

pub struct TodoWindow {
    document: Entity<Document>,
    list: ListState,
    query_input: Entity<InputState>,
    quick_add_input: Entity<InputState>,
    edit_input: Entity<InputState>,
    root_focus: FocusHandle,
    list_focus: FocusHandle,
    scroll: UniformListScrollHandle,
    /// The last edit submission's number; a save's result applies only to its own draft.
    submissions: u64,
    /// The draft that was open when the file became unreadable, kept for copying.
    lost_draft: Option<String>,
    /// Waiting for writes to settle before the window closes.
    closing: bool,
    /// A write failed while closing; the window stays open to show it.
    close_failed: bool,
    /// Every write settled; the window may close.
    may_close: bool,
    _date_check: Task<()>,
    _subscriptions: Vec<Subscription>,
}

impl TodoWindow {
    /// The window for `path` (or the empty state without one).
    pub fn new(
        path: Option<PathBuf>,
        recent: RecentFiles,
        options: Options,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let document = cx.new(|_| Document::new(recent, options));
        let query_input = cx.new(|cx| fields::query_state(window, cx));
        let quick_add_input = cx.new(|cx| fields::quick_add_state(window, cx));
        let edit_input = cx.new(|cx| fields::editor_state(window, cx));
        let subscriptions = vec![
            cx.subscribe_in(&document, window, Self::on_document_event),
            cx.subscribe(&query_input, |this, input, event, cx| {
                if let InputEvent::Change = event {
                    this.list.set_query(&input.read(cx).value());
                    this.refresh(cx);
                }
            }),
            cx.subscribe_in(&quick_add_input, window, |this, _, event, _, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.quick_add(cx);
                }
            }),
            cx.subscribe_in(&edit_input, window, |this, _, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.save_edit(window, cx);
                }
            }),
            cx.observe_window_appearance(window, |_, window, cx| {
                style::sync_theme(Some(window), cx);
            }),
        ];
        app_actions::register(window, cx);
        let this = cx.entity().downgrade();
        window.on_window_should_close(cx, move |window, cx| {
            this.update(cx, |this, cx| this.should_close(window, cx))
                .unwrap_or(true)
        });
        let date_check = cx.spawn(async move |this, cx| loop {
            cx.background_executor().timer(DATE_CHECK).await;
            let checked = this.update(cx, |this, cx| {
                if list::today() != this.list.today() {
                    this.refresh(cx);
                }
            });
            if checked.is_err() {
                break;
            }
        });
        let root_focus = cx.focus_handle();
        window.focus(&root_focus, cx);
        if let Some(path) = path {
            document.update(cx, |document, cx| document.open(path, cx));
        }
        Self {
            document,
            list: ListState::default(),
            query_input,
            quick_add_input,
            edit_input,
            root_focus,
            list_focus: cx.focus_handle(),
            scroll: UniformListScrollHandle::new(),
            submissions: 0,
            lost_draft: None,
            closing: false,
            close_failed: false,
            may_close: false,
            _date_check: date_check,
            _subscriptions: subscriptions,
        }
    }

    fn on_document_event(
        &mut self,
        _: &Entity<Document>,
        event: &DocumentEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            DocumentEvent::Opened(path) => {
                self.start_over(window, cx);
                self.lost_draft = None;
                let name = path.file_name().unwrap_or(path.as_os_str());
                window.set_window_title(&name.to_string_lossy());
                window.focus(&self.list_focus, cx);
            }
            DocumentEvent::Closed => {
                if self.draft_is_dirty(cx) {
                    self.lost_draft = Some(self.typed(cx));
                }
                self.start_over(window, cx);
                window.set_window_title("Tuxedo");
                window.focus(&self.root_focus, cx);
            }
            DocumentEvent::Reloaded => self.list.clear_selection(),
            DocumentEvent::Changed => {}
            DocumentEvent::Written(done) => self.written(done, window, cx),
        }
        self.refresh(cx);
    }

    /// Another file (or none): the Inbox without a Query, selection, scroll or edit. Quick add
    /// text stays: only its successful submission or the person clears it.
    fn start_over(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.list.reset();
        for input in [&self.query_input, &self.edit_input] {
            input.update(cx, |input, cx| {
                input.set_readonly(false, cx);
                input.set_value("", window, cx);
            });
        }
        self.scroll.scroll_to_item(0, ScrollStrategy::Top);
    }

    /// A write finished: the text it was typed from is no longer needed once it landed.
    fn written(&mut self, done: &WriteDone, window: &mut Window, cx: &mut Context<Self>) {
        if !done.written {
            // The file may have changed under the selection.
            self.list.clear_selection();
            self.close_failed |= self.closing;
        }
        let mut notice = done.message.clone();
        match &done.origin {
            Origin::Edit(id) => self.edit_saved(*id, done.written, &mut notice, window, cx),
            Origin::QuickAdd(text) if done.written => {
                if self.quick_add_input.read(cx).value() == *text {
                    self.quick_add_input
                        .update(cx, |input, cx| input.set_value("", window, cx));
                }
                // Quick add appends, so the new item is the file's last one.
                self.refresh(cx);
                let file = self.document.read(cx).session().file();
                let last = file.map(|file| file.items.len().saturating_sub(1));
                let shown = self
                    .list
                    .rows()
                    .contains(&list::Row::Item(last.unwrap_or(0)));
                if notice.is_none() && !shown {
                    notice = Some("Added outside this view.".to_owned());
                }
            }
            Origin::Delete(description) if done.written => {
                notice = Some(format!("Deleted “{description}” — Undo ⌘Z"));
            }
            Origin::QuickAdd(_) | Origin::Delete(_) | Origin::Other => {}
        }
        // A failure stays visible through reloads and file switches.
        let kept = !done.written;
        self.document
            .update(cx, |document, cx| document.set_notice(notice, kept, cx));
    }

    fn set_notice(&mut self, notice: Option<String>, cx: &mut Context<Self>) {
        self.document
            .update(cx, |document, cx| document.set_notice(notice, false, cx));
    }

    fn has_file(&self, cx: &App) -> bool {
        self.document.read(cx).session().file().is_some()
    }

    /// Refilters the list after the file, the Query or the date changed.
    fn refresh(&mut self, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        self.list.refresh(file, list::today());
        cx.notify();
    }

    /// Selects a clicked row, unless a draft is open elsewhere.
    fn select_row(&mut self, action: &SelectRow, window: &mut Window, cx: &mut Context<Self>) {
        if action.revision != self.document.read(cx).session().revision() {
            return;
        }
        let editing_it = self.list.editing.as_ref().is_some_and(|editing| {
            editing.line_number == action.line_number && editing.raw == action.raw
        });
        if editing_it {
            window.focus(&self.edit_input.focus_handle(cx), cx);
            return;
        }
        if self.draft_blocks(window, cx) {
            return;
        }
        let file = self.document.read(cx).session().file();
        if self.list.select_line(action.line_number, &action.raw, file) {
            self.scroll_to_selection(cx);
            window.focus(&self.list_focus, cx);
            if action.edit {
                self.start_edit(window, cx);
            }
        }
    }

    /// Moves the selection one item up (`-1`) or down (`1`).
    fn step(&mut self, direction: isize, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        self.list.step(direction, file);
        self.scroll_to_selection(cx);
    }

    fn scroll_to_selection(&mut self, cx: &mut Context<Self>) {
        if let Some(position) = self.list.selected() {
            self.scroll
                .scroll_to_item(position, ScrollStrategy::Nearest);
        }
        cx.notify();
    }

    fn select_view(&mut self, view: View, window: &mut Window, cx: &mut Context<Self>) {
        if self.draft_blocks(window, cx) {
            return;
        }
        self.list.set_view(view);
        self.scroll.scroll_to_item(0, ScrollStrategy::Top);
        self.refresh(cx);
        window.focus(&self.list_focus, cx);
    }

    fn toggle_completed_section(&mut self, cx: &mut Context<Self>) {
        self.list.toggle_completed();
        self.refresh(cx);
    }

    fn clear_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.query_input
            .update(cx, |input, cx| input.set_value("", window, cx));
        self.list.set_query("");
        self.refresh(cx);
        window.focus(&self.list_focus, cx);
    }

    /// Focuses Quick add or the search field, which exist only while a file is open.
    fn focus_field(&mut self, query: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.has_file(cx) {
            let input = if query {
                &self.query_input
            } else {
                &self.quick_add_input
            };
            window.focus(&input.focus_handle(cx), cx);
        }
    }

    /// Opens `path`, unless a draft would be lost.
    fn open_path(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        if !self.draft_blocks(window, cx) {
            self.document
                .update(cx, |document, cx| document.open(path, cx));
        }
    }

    fn open_dialog(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.draft_blocks(window, cx) {
            return;
        }
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(mut paths))) = paths.await {
                if let Some(path) = paths.pop() {
                    this.update_in(cx, |this, window, cx| this.open_path(path, window, cx))
                        .ok();
                }
            }
        })
        .detach();
    }

    fn copy_lost_draft(&mut self, cx: &mut Context<Self>) {
        if let Some(draft) = &self.lost_draft {
            cx.write_to_clipboard(ClipboardItem::new_string(draft.clone()));
        }
    }

    fn about(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let detail = format!("Version {}", env!("CARGO_PKG_VERSION"));
        drop(window.prompt(PromptLevel::Info, "Tuxedo", Some(&detail), &["OK"], cx));
    }
}

mod app_actions;
mod commands;
mod editing;
mod render;
mod shutdown;
#[cfg(test)]
mod tests;
