//! Hands the views what they render, and wires every action to the window's handlers.

use std::ops::Range;

use gpui_kit::component::input;
use gpui_kit::*;

use super::TodoWindow;
use crate::actions::*;
use crate::ui::row::{editor_row, todo_row, RowProps};
use crate::ui::{empty, layout};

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
            .on_action(cx.listener(|this, _: &SelectPrevious, _, cx| {
                this.select(this.list.selected().saturating_sub(1), cx);
            }))
            .on_action(cx.listener(|this, _: &SelectNext, _, cx| {
                this.select(this.list.selected() + 1, cx);
            }))
            .on_action(cx.listener(|this, action: &SelectRow, window, cx| {
                this.select(action.position, cx);
                window.focus(&this.list_focus, cx);
                if action.edit {
                    this.start_edit(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &EditItem, window, cx| this.start_edit(window, cx)))
            .on_action(cx.listener(|this, _: &ToggleComplete, _, cx| {
                if let Some(index) = this.list.selected_item() {
                    this.toggle_complete(index, cx);
                }
            }))
            .on_action(cx.listener(|this, action: &ToggleItem, _, cx| this.toggle_item(action, cx)))
            .on_action(cx.listener(|this, _: &DeleteItem, _, cx| this.delete(cx)))
    }

    fn render_list(&self, cx: &mut Context<Self>) -> AnyElement {
        let frame = layout::list(&self.list_focus, self.list.editing.is_none());
        let file = self.document.read(cx).session().file();
        let edited = file.and_then(|file| self.list.edited_item(file));
        // An edited line that the file no longer holds stays editable above the list.
        let orphan = self
            .list
            .editing
            .as_ref()
            .filter(|_| !edited.is_some_and(|index| self.list.visible().contains(&index)));
        let frame = frame.children(orphan.map(|editing| {
            editor_row(
                editing.line_number,
                &self.edit_input,
                editing.error.clone(),
                cx,
            )
        }));
        if self.list.visible().is_empty() {
            return frame.child(empty::no_items(cx)).into_any_element();
        }
        let rows = cx
            .processor(|this, range: Range<usize>, window, cx| this.render_rows(range, window, cx));
        frame
            .child(layout::rows(self.list.visible().len(), &self.scroll, rows))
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
                let index = *self.list.visible().get(position)?;
                let item = file.items.get(index)?;
                Some(match &self.list.editing {
                    Some(editing) if edited == Some(index) => editor_row(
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
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let root = self.route(layout::root(&self.root_focus, cx), cx);
        let document = self.document.read(cx);
        if document.session().file().is_none() {
            let reason = document.empty_reason().map(str::to_owned);
            return root.child(empty::no_file(reason.as_deref(), cx));
        }
        let notice = self
            .list
            .query_error()
            .or(document.notice())
            .map(str::to_owned);
        let list = self.render_list(cx);
        root.child(layout::content(
            &self.query_input,
            &self.quick_add_input,
            notice.as_deref(),
            list,
            cx,
        ))
    }
}
