//! Hands the views what they render, and wires every action to the window's handlers.

use std::ops::Range;

use gpui_kit::component::input;
use gpui_kit::*;

use super::TodoWindow;
use crate::actions::*;
use crate::list::Row;
use crate::ui::empty::{empty, Empty};
use crate::ui::row::{completed_header, editor_row, todo_row, RowProps};
use crate::ui::sidebar::{sidebar, SidebarProps};
use crate::ui::{fields, layout};
use crate::views::{Counts, View};

impl TodoWindow {
    /// Wires every action to its handler.
    fn route(&self, root: Stateful<Div>, cx: &mut Context<Self>) -> Stateful<Div> {
        root.on_action(cx.listener(|this, _: &Open, _, cx| this.open_dialog(cx)))
            .on_action(cx.listener(|this, action: &OpenRecent, _, cx| {
                let path = action.path.clone();
                this.document
                    .update(cx, |document, cx| document.open(path, cx));
            }))
            .on_action(cx.listener(|this, _: &ClearRecent, _, cx| {
                this.document
                    .update(cx, |document, cx| document.clear_recent(cx));
            }))
            .on_action(cx.listener(|this, _: &About, window, cx| this.about(window, cx)))
            .on_action(cx.listener(|this, _: &input::Escape, window, cx| this.escape(window, cx)))
            .on_action(cx.listener(|this, _: &UndoChange, _, cx| this.undo(cx)))
            .on_action(cx.listener(|this, _: &QuickAdd, window, cx| {
                window.focus(&this.quick_add_input.focus_handle(cx), cx);
            }))
            .on_action(cx.listener(|this, _: &FocusQuery, window, cx| {
                window.focus(&this.query_input.focus_handle(cx), cx);
            }))
            .on_action(cx.listener(|this, _: &SelectPrevious, _, cx| this.step(-1, cx)))
            .on_action(cx.listener(|this, _: &SelectNext, _, cx| this.step(1, cx)))
            .on_action(cx.listener(|this, action: &SelectRow, window, cx| {
                this.select(action.position, cx);
                window.focus(&this.list_focus, cx);
                if action.edit {
                    this.start_edit(window, cx);
                }
            }))
            .on_action(cx.listener(|this, action: &SelectView, window, cx| {
                this.select_view(action.view.clone(), cx);
                window.focus(&this.list_focus, cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleCompletedSection, _, cx| {
                this.toggle_completed_section(cx)
            }))
            .on_action(
                cx.listener(|this, _: &ClearSearch, window, cx| this.clear_search(window, cx)),
            )
            .on_action(cx.listener(|this, _: &EditItem, window, cx| this.start_edit(window, cx)))
            .on_action(cx.listener(|this, _: &ToggleComplete, _, cx| {
                if let Some(index) = this.list.selected_item() {
                    this.toggle_complete(index, cx);
                }
            }))
            .on_action(cx.listener(|this, action: &ToggleItem, _, cx| this.toggle_item(action, cx)))
            .on_action(cx.listener(|this, _: &DeleteItem, _, cx| this.delete(cx)))
    }

    /// What the sheet shows instead of rows, if anything.
    fn empty_state(&self, cx: &App) -> Option<Empty<'static>> {
        let file = self.document.read(cx).session().file()?;
        if self.list.shows_items() {
            None
        } else if file.items.is_empty() {
            Some(Empty::NoItems)
        } else if self.list.has_query() && self.list.rows().is_empty() {
            Some(Empty::NoMatches)
        } else if *self.list.view() == View::Completed {
            Some(Empty::NothingCompleted)
        } else {
            Some(Empty::CaughtUp)
        }
    }

    fn render_list(&self, cx: &mut Context<Self>) -> AnyElement {
        let frame = layout::list(&self.list_focus, self.list.editing.is_none());
        let file = self.document.read(cx).session().file();
        let edited = file.and_then(|file| self.list.edited_item(file));
        // An edited line that the file no longer holds stays editable above the list.
        let shown = |index| self.list.rows().contains(&Row::Item(index));
        let orphan = self
            .list
            .editing
            .as_ref()
            .filter(|_| !edited.is_some_and(shown));
        let frame = frame
            .children(orphan.map(|editing| {
                editor_row(
                    false,
                    editing.line_number,
                    &self.edit_input,
                    editing.error.clone(),
                    cx,
                )
            }))
            .children(self.empty_state(cx).map(|state| empty(state, cx)));
        if self.list.rows().is_empty() {
            return frame.into_any_element();
        }
        let rows = cx
            .processor(|this, range: Range<usize>, window, cx| this.render_rows(range, window, cx));
        frame
            .child(layout::rows(self.list.rows().len(), &self.scroll, rows))
            .into_any_element()
    }

    fn render_rows(
        &mut self,
        range: Range<usize>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let Some(file) = self.document.read(cx).session().file() else {
            return Vec::new();
        };
        let edited = self.list.edited_item(file);
        let list_focused = self.list_focus.is_focused(window);
        range
            .filter_map(|position| {
                let index = match *self.list.rows().get(position)? {
                    Row::Item(index) => index,
                    Row::Completed { count, expanded } => {
                        return Some(completed_header(count, expanded, cx))
                    }
                };
                let item = file.items.get(index)?;
                Some(match &self.list.editing {
                    Some(editing) if edited == Some(index) => editor_row(
                        item.completed,
                        item.line_number,
                        &self.edit_input,
                        editing.error.clone(),
                        cx,
                    ),
                    _ => {
                        let props = RowProps {
                            item,
                            position,
                            today: self.list.today(),
                            selected: position == self.list.selected(),
                            list_focused,
                        };
                        todo_row(props, cx)
                    }
                })
            })
            .collect()
    }
}

impl Render for TodoWindow {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = self.route(layout::root(&self.root_focus, cx), cx);
        let document = self.document.read(cx);
        let file = document.session().file();
        let counts = file.map(|file| Counts::of(file, self.list.today()));
        let file_name = file
            .and_then(|file| file.path.file_name())
            .map(|name| name.to_string_lossy().into_owned());
        let side = sidebar(
            SidebarProps {
                file_name: file_name.as_deref(),
                recent: document.recent().paths(),
                counts: counts.as_ref(),
                view: self.list.view(),
                today: self.list.today(),
            },
            cx,
        );
        let notice = self
            .list
            .query_error()
            .or(document.notice())
            .map(str::to_owned);
        if file.is_none() {
            let reason = document.empty_reason().map(str::to_owned);
            let body = empty(
                Empty::NoFile {
                    reason: reason.as_deref(),
                },
                cx,
            );
            let sheet = layout::sheet(None, None, body, notice.as_deref(), cx);
            return root.child(side).child(sheet);
        }
        let invalid = self.list.query_error().is_some();
        let search = fields::search(&self.query_input, invalid, window, cx);
        let heading = layout::heading(self.list.view().title(), search);
        let add_row = fields::add_row(&self.quick_add_input, window, cx).into_any_element();
        let list = self.render_list(cx);
        let sheet = layout::sheet(Some(heading), Some(add_row), list, notice.as_deref(), cx);
        root.child(side).child(sheet)
    }
}
