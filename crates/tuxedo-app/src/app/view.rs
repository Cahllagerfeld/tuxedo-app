//! The window's layout: the empty state, or the Query and Quick add fields, the notice line and
//! the list. Rendering and action wiring only; the behavior lives in `app.rs`.

use gpui_kit::base::v_flex;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{self, Input};
use gpui_kit::component::ActiveTheme;
use gpui_kit::prelude::FluentBuilder;

use super::*;
use crate::row_view::{editor_row, todo_row, RowState};

const COLUMN_WIDTH: Pixels = px(720.);

impl Render for TodoWindow {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let root = div()
            .id("tuxedo")
            .key_context("Tuxedo")
            .size_full()
            .bg(theme.background)
            .text_color(theme.foreground)
            .font_family(theme.font_family.clone())
            .on_action(cx.listener(|this, _: &Open, window, cx| this.open_dialog(window, cx)))
            .on_action(cx.listener(|this, action: &OpenRecent, window, cx| {
                this.open(action.path.clone(), window, cx)
            }))
            .on_action(cx.listener(|this, _: &ClearRecent, _, cx| this.clear_recent(cx)))
            .on_action(cx.listener(|this, _: &About, window, cx| this.about(window, cx)))
            .on_action(cx.listener(|this, _: &input::Escape, window, cx| this.escape(window, cx)));
        if self.session.file().is_none() {
            return root.child(self.render_empty(cx)).into_any_element();
        }
        root.on_action(cx.listener(|this, _: &UndoChange, window, cx| this.undo(window, cx)))
            .on_action(cx.listener(|this, _: &QuickAdd, window, cx| {
                window.focus(&this.quick_add_input.focus_handle(cx), cx);
            }))
            .on_action(cx.listener(|this, _: &FocusQuery, window, cx| {
                window.focus(&this.query_input.focus_handle(cx), cx);
            }))
            .on_action(cx.listener(|this, _: &SelectPrevious, _, cx| {
                this.select(this.selected.saturating_sub(1), cx)
            }))
            .on_action(
                cx.listener(|this, _: &SelectNext, _, cx| this.select(this.selected + 1, cx)),
            )
            .on_action(cx.listener(|this, _: &EditItem, window, cx| this.start_edit(window, cx)))
            .on_action(cx.listener(|this, _: &ToggleComplete, window, cx| {
                if let Some(index) = this.selected_item() {
                    this.toggle_complete(index, window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &DeleteItem, window, cx| this.delete(window, cx)))
            .child(
                v_flex()
                    .size_full()
                    .max_w(COLUMN_WIDTH)
                    .mx_auto()
                    .px_6()
                    .pt_6()
                    .pb_2()
                    .gap_3()
                    .child(Input::new(&self.query_input))
                    .child(Input::new(&self.quick_add_input))
                    .children(self.render_notice(cx))
                    .child(self.render_list(cx)),
            )
            .into_any_element()
    }
}

impl TodoWindow {
    fn render_empty(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let muted = cx.theme().muted_foreground;
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .gap_3()
            .p_6()
            .child(div().text_lg().child("No Todo file open"))
            .children(self.empty_reason.clone().map(|reason| {
                div()
                    .max_w(COLUMN_WIDTH)
                    .text_sm()
                    .text_center()
                    .text_color(muted)
                    .child(reason)
            }))
            .child(
                Button::new("open")
                    .primary()
                    .label("Open…")
                    .on_click(cx.listener(|this, _, window, cx| this.open_dialog(window, cx))),
            )
    }

    /// The invalid Query's reason, or else the last notice.
    fn render_notice(&self, cx: &App) -> Option<impl IntoElement> {
        let notice = self.query_error.as_ref().or(self.notice.as_ref())?;
        Some(
            div()
                .px_1()
                .text_sm()
                .text_color(cx.theme().muted_foreground)
                .child(notice.clone()),
        )
    }

    fn render_list(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let muted = cx.theme().muted_foreground;
        let list = div()
            .id("list")
            .track_focus(&self.list_focus)
            .when(self.editing.is_none(), |list| {
                list.key_context(LIST_CONTEXT)
            })
            .flex_1()
            .min_h_0()
            .w_full();
        // An edited line that the file no longer holds stays editable above the list.
        let edited_shown = self
            .edited_item()
            .is_some_and(|index| self.visible.contains(&index));
        let orphan_editor = self
            .editing
            .as_ref()
            .filter(|_| !edited_shown)
            .map(|editing| {
                editor_row(
                    editing.line_number,
                    &self.edit_input,
                    editing.error.clone(),
                    cx,
                )
            });
        let list = list.children(orphan_editor);
        if self.visible.is_empty() {
            return list.child(
                div()
                    .p_2()
                    .text_sm()
                    .text_color(muted)
                    .child("No matching Todo items"),
            );
        }
        let rows = cx.processor(|this, range: std::ops::Range<usize>, window, cx| {
            range
                .map(|position| this.render_row(position, window, cx))
                .collect::<Vec<_>>()
        });
        list.child(
            uniform_list("rows", self.visible.len(), rows)
                .track_scroll(&self.scroll)
                .size_full(),
        )
    }

    fn render_row(
        &self,
        position: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let index = self.visible[position];
        let file = self
            .session
            .file()
            .expect("rows exist only for an open file");
        let item = &file.items[index];
        if let Some(editing) = self
            .editing
            .as_ref()
            .filter(|_| self.edited_item() == Some(index))
        {
            return editor_row(
                item.line_number,
                &self.edit_input,
                editing.error.clone(),
                cx,
            )
            .into_any_element();
        }
        let state = RowState {
            selected: position == self.selected,
            list_focused: self.list_focus.is_focused(window),
        };
        let (line_number, raw) = (item.line_number, item.raw.clone());
        let on_toggle = cx.listener(move |this, _: &bool, window, cx| {
            if let Some(index) = this.index_of(line_number, &raw) {
                this.toggle_complete(index, window, cx);
            }
        });
        todo_row(item, self.today, state, on_toggle, cx)
            .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                this.select(position, cx);
                window.focus(&this.list_focus, cx);
                if event.click_count() == 2 {
                    this.start_edit(window, cx);
                }
            }))
            .into_any_element()
    }
}
