//! The Tuxedo window. It owns the [`Document`], the [`ListState`] and the text fields, routes
//! actions and field events to them, and hands the views what they render.

use std::path::PathBuf;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::*;
use tuxedo_core::{CoreError, TodoLine};

use crate::actions::ToggleItem;
use crate::document::{Document, DocumentEvent, Options};
use crate::jobs::{Origin, WriteDone};
use crate::list::{self, ListState};
use crate::recent::RecentFiles;
use crate::ui::{fields, style};
use crate::views::View;

const EDITED_LINE_CHANGED: &str = "This Todo item changed on disk. Press Escape to see it.";

pub struct TodoWindow {
    document: Entity<Document>,
    list: ListState,
    query_input: Entity<InputState>,
    quick_add_input: Entity<InputState>,
    edit_input: Entity<InputState>,
    root_focus: FocusHandle,
    list_focus: FocusHandle,
    scroll: UniformListScrollHandle,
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
            cx.subscribe_in(&edit_input, window, |this, _, event, _, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.save_edit(cx);
                }
            }),
            cx.observe_window_appearance(window, |_, window, cx| {
                style::sync_theme(Some(window), cx);
            }),
        ];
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
                self.list.reset();
                let name = path.file_name().unwrap_or(path.as_os_str());
                window.set_window_title(&name.to_string_lossy());
                window.focus(&self.list_focus, cx);
            }
            DocumentEvent::Closed => {
                self.list.reset();
                window.set_window_title("Tuxedo");
                window.focus(&self.root_focus, cx);
            }
            DocumentEvent::Changed => {}
            DocumentEvent::Written(done) => self.written(done, window, cx),
        }
        self.refresh(cx);
    }

    /// A write finished: the text it was typed from is no longer needed once it landed.
    fn written(&mut self, done: &WriteDone, window: &mut Window, cx: &mut Context<Self>) {
        let mut notice = done.message.clone();
        match &done.origin {
            Origin::Edit if done.written => {
                self.list.editing = None;
                if self.edit_input.focus_handle(cx).is_focused(window) {
                    window.focus(&self.list_focus, cx);
                }
            }
            Origin::Edit => {
                if let Some(editing) = &mut self.list.editing {
                    editing.saving = false;
                    editing.error = notice.take();
                }
            }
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
        self.set_notice(notice, cx);
    }

    fn set_notice(&mut self, notice: Option<String>, cx: &mut Context<Self>) {
        self.document
            .update(cx, |document, cx| document.set_notice(notice, cx));
    }

    /// Refilters the list after the file or the Query changed.
    fn refresh(&mut self, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        self.list.refresh(file, list::today());
        cx.notify();
    }

    /// Queues a write; a refusal becomes the notice.
    fn command(
        &mut self,
        origin: Origin,
        cx: &mut Context<Self>,
        prepare: impl FnOnce(
            &tuxedo_core::TodoSession,
        ) -> Result<tuxedo_core::TodoWriteRequest, CoreError>,
    ) {
        let result = self
            .document
            .update(cx, |document, cx| document.command(origin, cx, prepare));
        if let Err(message) = result {
            self.set_notice(Some(message), cx);
        }
    }

    fn select(&mut self, position: usize, cx: &mut Context<Self>) {
        if self.list.select(position) {
            self.scroll_to_selection(cx);
        }
    }

    /// Moves the selection one item up (`-1`) or down (`1`).
    fn step(&mut self, direction: isize, cx: &mut Context<Self>) {
        self.list.step(direction);
        self.scroll_to_selection(cx);
    }

    fn scroll_to_selection(&mut self, cx: &mut Context<Self>) {
        self.scroll
            .scroll_to_item(self.list.selected(), ScrollStrategy::Nearest);
        cx.notify();
    }

    fn select_view(&mut self, view: View, cx: &mut Context<Self>) {
        self.list.set_view(view);
        self.scroll.scroll_to_item(0, ScrollStrategy::Top);
        self.refresh(cx);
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

    fn toggle_complete(&mut self, index: usize, cx: &mut Context<Self>) {
        let today = list::today();
        self.command(Origin::Other, cx, |session| {
            let target = session.target(index).ok_or(CoreError::StaleCommand)?;
            let completed = !session.file().expect("a target needs a file").items[index].completed;
            session.prepare_completion(target, completed, today)
        });
    }

    fn toggle_item(&mut self, action: &ToggleItem, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        if let Some(index) =
            file.and_then(|file| list::index_of(file, action.line_number, &action.raw))
        {
            self.toggle_complete(index, cx);
        }
    }

    fn delete(&mut self, cx: &mut Context<Self>) {
        let file = self.document.read(cx).session().file();
        let selected = self.list.selected_item();
        if let Some((index, file)) = selected.zip(file) {
            let origin = Origin::Delete(file.items[index].description.clone());
            self.command(origin, cx, |session| {
                session.prepare_delete(session.target(index).ok_or(CoreError::StaleCommand)?)
            });
        }
    }

    fn undo(&mut self, cx: &mut Context<Self>) {
        self.command(Origin::Other, cx, |session| session.prepare_undo());
    }

    fn quick_add(&mut self, cx: &mut Context<Self>) {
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

    fn start_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(file) = self.document.read(cx).session().file() else {
            return;
        };
        if let Some(raw) = self.list.start_edit(file) {
            self.edit_input
                .update(cx, |input, cx| input.set_value(raw, window, cx));
            window.focus(&self.edit_input.focus_handle(cx), cx);
            cx.notify();
        }
    }

    fn save_edit(&mut self, cx: &mut Context<Self>) {
        if self
            .list
            .editing
            .as_ref()
            .is_none_or(|editing| editing.saving)
        {
            return;
        }
        let typed = self.edit_input.read(cx).value().to_string();
        let file = self.document.read(cx).session().file();
        let line = match file.and_then(|file| Some((file, self.list.edited_item(file)?))) {
            Some((file, index)) => TodoLine::edit_of(&typed, &file.items[index])
                .map(|line| (index, line))
                .map_err(str::to_owned),
            None => Err(EDITED_LINE_CHANGED.to_owned()),
        };
        let today = list::today();
        let queued = line.and_then(|(index, line)| {
            self.document.update(cx, |document, cx| {
                document.command(Origin::Edit, cx, |session| {
                    let target = session.target(index).ok_or(CoreError::StaleCommand)?;
                    session.prepare_edit(target, line, today)
                })
            })
        });
        let editing = self.list.editing.as_mut().expect("checked above");
        editing.saving = queued.is_ok();
        editing.error = queued.err();
        cx.notify();
    }

    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.list.cancel_edit();
        let has_file = self.document.read(cx).session().file().is_some();
        let focus = if has_file {
            &self.list_focus
        } else {
            &self.root_focus
        };
        window.focus(focus, cx);
        cx.notify();
    }

    fn open_dialog(&mut self, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        let document = self.document.downgrade();
        cx.spawn(async move |_, cx| {
            if let Ok(Ok(Some(mut paths))) = paths.await {
                if let Some(path) = paths.pop() {
                    document
                        .update(cx, |document, cx| document.open(path, cx))
                        .ok();
                }
            }
        })
        .detach();
    }

    fn about(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let detail = format!("Version {}", env!("CARGO_PKG_VERSION"));
        drop(window.prompt(PromptLevel::Info, "Tuxedo", Some(&detail), &["OK"], cx));
    }
}

mod render;
#[cfg(test)]
mod tests;
