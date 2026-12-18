//! List view: the main pane's states (loading, unavailable, empty), the Todo item list, and the
//! status bar. Rows themselves render in `todo_row`.

use gpui_kit::assets::IconName;
use gpui_kit::component::button::ButtonVariant;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{h_flex, v_flex, Icon, WindowExt as _};
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use std::ops::Range;
use std::rc::Rc;
use std::time::Duration;

use tuxedo_core::{
    query_with_condition, query_with_condition_at, query_word_at, todo_facets, CompletionView,
    Facets, QueryCondition, TodoDate, TodoLine, TodoSortOrder, TodoTarget, WorkspaceSnapshot,
};

use super::TuxedoApp;
use crate::command_queue::{Command, TodoCommand};
use crate::completion_field::{self, Completion, CompletionKey, OnAccept};
use crate::model::{SessionModel, SessionState};
use crate::query_ui::{self, FilterEdit, OnEdit, Suggestion};
use crate::saved_views_ui;
use crate::theme::{hex, Palette};
use crate::todo_commands::{self, local_today, Replied, Reply};
use crate::todo_line_ui::LineField;
use crate::todo_projection::{locale_compare, Row, TodoProjection};
use crate::todo_row::{self, ROW_HEIGHT};

use super::row_editor::{
    self, CursorDown, CursorUp, DeleteRow, EditContext, EditLine, EditRow, Guards, LineKind,
    MoveRowDown, MoveRowUp, RowEdit, ToggleRow,
};

/// Below this window width the query bar drops its shortcut hint and button label, so the
/// field keeps room beside an open sidebar, and rows show one token and a count.
const COMPACT_WINDOW_WIDTH: f32 = 960.;

/// How often the List view checks whether the local date changed.
const DATE_POLL: Duration = Duration::from_secs(60);

/// Why Option-Up/Down did nothing while the List is sorted by Due date or grouped.
const REORDER_NOTICE: &str = "To move Todo items, set Sort to File and Group to None.";
/// Why a drop did nothing: the list changed after the row was picked up.
const LIST_CHANGED_NOTICE: &str = "The list changed while dragging. Nothing was moved.";

pub const QUICK_ADD_PLACEHOLDER: &str = "Add a Todo item: Buy milk +Home @store due:2026-11-10";

/// List-view-local UI state: the projection of the selected Todo file into displayed rows,
/// with its query, sort, and grouping, the query field's autocomplete, and the quick add line.
pub(super) struct ListView {
    pub(super) projection: TodoProjection,
    query: Entity<InputState>,
    completion: Completion,
    /// Quick add: a new Todo item typed as a todo.txt line.
    pub(super) quick_add: LineField,
    /// The row being edited in place, if any.
    pub(super) editing: Option<EditLine>,
    /// The whole Todo file's Projects, Contexts, and Priorities, which line autocomplete offers.
    pub(super) line_facets: Facets,
    /// The list itself takes focus for the keyboard row cursor.
    pub(super) list_focus: FocusHandle,
    pub(super) scroll: UniformListScrollHandle,
    /// The projected row under the keyboard cursor, and its item's physical line.
    pub(super) cursor: Option<usize>,
    pub(super) cursor_line: Option<u32>,
    /// Each Todo item's physical line, by item index, for the cursor's identity.
    pub(super) item_lines: Rc<[u32]>,
    /// A confirmed deletion's row and the reply that says when it is saved.
    deleting: Option<(usize, Reply)>,
    pub(super) guards: Guards,
    /// The row move in flight.
    moving: Option<Moving>,
    /// What the last mouse-down on a draggable row picked up. A drop moves this, never the
    /// drag's payload: GPUI builds that from the frame in which the drag starts, which a
    /// refresh after the mouse-down may have re-rendered with another item in the row.
    pressed: Option<Pickup>,
    /// The fields live in the window; set them there when an edit elsewhere changes them.
    pub(super) window: AnyWindowHandle,
    _subscriptions: [Subscription; 4],
    /// Recomputes the projection when the local date changes.
    _date_watch: Task<()>,
}

impl ListView {
    pub(super) fn new(window: &mut Window, cx: &mut Context<TuxedoApp>) -> Self {
        // Screenshot mode: `TUXEDO_WIDTH=<px>` narrows the window, e.g. to its 640 px minimum.
        #[cfg(feature = "screenshot")]
        if let Some(width) = std::env::var("TUXEDO_WIDTH")
            .ok()
            .and_then(|v| v.parse::<f32>().ok())
        {
            window.resize(size(px(width), window.viewport_size().height));
        }
        let query = cx.new(|cx| InputState::new(window, cx).placeholder(query_ui::PLACEHOLDER));
        // Any edit, caret move, or focus change: take the text verbatim and whether the caret
        // ends the focused field, which makes a final condition word a prefix while typed.
        let changed = cx.observe_in(&query, window, |app, _, window, cx| {
            if app.list_view.query_changed(window, cx) {
                app.session_changed(cx);
            } else {
                // A caret move can change the word autocomplete completes.
                cx.notify();
            }
        });
        let focus = cx.subscribe_in(&query, window, |app, _, event: &InputEvent, window, cx| {
            if matches!(event, InputEvent::Focus | InputEvent::Blur)
                && app.list_view.query_changed(window, cx)
            {
                app.session_changed(cx);
            }
        });
        let quick_add = cx.new(|cx| InputState::new(window, cx).placeholder(QUICK_ADD_PLACEHOLDER));
        let quick_changed = cx.observe(&quick_add, |app, _, cx| {
            app.list_view.quick_add.changed(cx);
            cx.notify();
        });
        // The one submit path: Enter the open panel did not take reaches the field.
        let quick_enter = cx.subscribe_in(
            &quick_add,
            window,
            |app, _, event: &InputEvent, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    ListView::submit_quick_add(app, window, cx);
                }
            },
        );
        let date_watch = cx.spawn(async move |app, cx| loop {
            cx.background_executor().timer(DATE_POLL).await;
            let changed = app.update(cx, |app, cx| {
                if app.list_view.projection.today() != local_today() {
                    app.session_changed(cx);
                }
            });
            if changed.is_err() {
                break;
            }
        });
        Self {
            projection: TodoProjection::new(local_today()),
            query,
            completion: Completion::default(),
            quick_add: LineField::new(quick_add, cx),
            editing: None,
            line_facets: Facets::default(),
            list_focus: cx.focus_handle(),
            scroll: UniformListScrollHandle::new(),
            cursor: None,
            cursor_line: None,
            item_lines: Rc::from([]),
            deleting: None,
            guards: Guards::default(),
            moving: None,
            pressed: None,
            window: window.window_handle(),
            _subscriptions: [changed, focus, quick_changed, quick_enter],
            _date_watch: date_watch,
        }
    }

    /// Follows the field: a changed text reopens autocomplete and reparses; a changed typing
    /// state (caret at the end of the focused field) only re-evaluates the last word. Returns
    /// whether the projection needs recomputing.
    fn query_changed(&mut self, window: &Window, cx: &App) -> bool {
        let state = self.query.read(cx);
        let text = state.value().to_string();
        let typing = state.focus_handle(cx).is_focused(window)
            && state.selected_range() == (text.len()..text.len());
        let edited = text != self.projection.query();
        if !edited && typing == self.projection.typing() {
            return false;
        }
        if edited {
            self.completion.edited();
            self.projection.set_query(text);
        }
        self.projection.set_typing(typing);
        true
    }

    /// Recomputes the displayed rows after accepted session data, a query edit, or the local
    /// date changes. A different Workspace clears the query; the same one keeps it.
    pub(super) fn reproject(&mut self, selected: Option<&WorkspaceSnapshot>, today: TodoDate) {
        self.projection.sync(selected, today);
        self.line_facets = selected.map_or_else(Facets::default, |s| {
            todo_facets(&s.file, CompletionView::All, locale_compare)
        });
        self.item_lines = selected.map_or_else(
            || Rc::from([]),
            |s| s.file.items.iter().map(|item| item.line_number).collect(),
        );
        self.restore_cursor();
    }

    /// Cmd-N: puts the caret in the quick add line.
    pub(super) fn focus_quick_add(&self, window: &mut Window, cx: &mut Context<TuxedoApp>) {
        self.quick_add
            .input
            .update(cx, |state, cx| state.focus(window, cx));
    }

    /// Enter in quick add: validates the typed line and appends it to the shown Workspace's
    /// Todo file. A refused line shows why under the field; nothing is queued while the last
    /// line still saves.
    fn submit_quick_add(app: &mut TuxedoApp, window: &mut Window, cx: &mut Context<TuxedoApp>) {
        let field = &mut app.list_view.quick_add;
        if field.reply.is_some() || field.composing(window, cx) {
            return;
        }
        let text = field.submitted(cx);
        if text.trim().is_empty() {
            return;
        }
        let model = app.session.read(cx);
        let (Some(selected), Some(revision)) = (model.selected(), model.revision()) else {
            return;
        };
        let line = match TodoLine::new_item(&text, local_today()) {
            Ok(line) => line,
            Err(message) => {
                field.error = Some(message);
                return cx.notify();
            }
        };
        let reply = Reply::default();
        let command = Command::Todo(TodoCommand::Create {
            workspace_id: selected.workspace.id.clone(),
            revision,
            line: Box::new(line),
            reply: reply.clone(),
        });
        field.set_saving(Some(reply), cx);
        app.session
            .update(cx, |model, cx| model.enqueue(command, cx));
        cx.notify();
    }

    /// Follows the line inputs' own commands: a saved (or possibly saved) quick add line
    /// empties its field, which keeps focus; a refused or failed one keeps its text.
    pub(super) fn follow_replies(
        &mut self,
        session: &Entity<SessionModel>,
        cx: &mut Context<TuxedoApp>,
    ) {
        if self.editing.is_some() {
            let model = session.read(cx);
            let context = EditContext {
                workspace_id: model.selected().map(|s| s.workspace.id.clone()),
                revision: model.revision(),
                switching: model.pending().is_some(),
                items: model.selected().map_or_else(Vec::new, |s| {
                    s.file
                        .items
                        .iter()
                        .map(|item| (item.line_number, item.raw.clone()))
                        .collect()
                }),
            };
            self.follow_edit(cx, context);
        }
        self.follow_delete();
        let shown = session.read(cx).selected().map(|s| s.workspace.id.clone());
        self.follow_move(shown.as_deref());
        let replied = self.quick_add.reply.as_ref().and_then(Reply::get);
        let Some(replied) = replied else {
            return;
        };
        // A saved line empties the field, unless it was cleared or undone meanwhile: a reply
        // never clears later edits.
        let unchanged = self.quick_add.holds_submitted(cx);
        self.quick_add.set_saving(None, cx);
        if unchanged && matches!(replied, Replied::Applied | Replied::Uncertain) {
            let input = self.quick_add.input.clone();
            let window = self.window;
            cx.defer(move |cx| {
                window
                    .update(cx, |_, window, cx| {
                        input.update(cx, |state, cx| state.replace_all("", window, cx))
                    })
                    .ok();
            });
        }
    }

    /// Delete / Backspace: asks before deleting the item under the row cursor. Confirming
    /// runs the deletion through the command queue; a refusal shows like other Todo commands.
    pub(super) fn confirm_delete(
        app: &mut TuxedoApp,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        let list = &app.list_view;
        let Some(row) = list.cursor.filter(|_| list.editing.is_none()) else {
            return;
        };
        let Some(Row::Item(index)) = list.projection.rows().get(row).copied() else {
            return;
        };
        let model = app.session.read(cx);
        let (Some(selected), Some(revision)) = (model.selected(), model.revision()) else {
            return;
        };
        let Some(item) = selected.file.items.get(index) else {
            return;
        };
        let target = todo_commands::target(selected, revision, item);
        let description = format!(
            "“{}” is removed from the Todo file. Undo last change (⌘Z) restores it.",
            item.raw.trim()
        );
        let view = cx.entity().downgrade();
        window.open_alert_dialog(cx, move |alert, _, _| {
            let (view, target) = (view.clone(), target.clone());
            alert
                .title("Delete Todo item?")
                .description(description.clone())
                .ok_text("Delete Todo item")
                .ok_variant(ButtonVariant::Danger)
                .cancel_text("Cancel")
                .show_cancel(true)
                .on_ok(move |_, _, cx| {
                    let target = target.clone();
                    view.update(cx, |app, cx| {
                        let reply = Reply::default();
                        app.list_view.deleting = Some((row, reply.clone()));
                        let command = Command::Todo(TodoCommand::Delete {
                            targets: vec![target],
                            reply,
                        });
                        app.session
                            .update(cx, |model, cx| model.enqueue(command, cx));
                    })
                    .ok();
                    true
                })
        });
    }

    /// Once a deletion is saved, the cursor moves on to the nearest remaining item by row: the
    /// lines after a deleted one shifted, so its line number now names another item.
    fn follow_delete(&mut self) {
        let Some(replied) = self.deleting.as_ref().and_then(|(_, reply)| reply.get()) else {
            return;
        };
        let Some((row, _)) = self.deleting.take() else {
            return;
        };
        if matches!(replied, Replied::Applied | Replied::Uncertain) && self.cursor.is_some() {
            self.cursor = Some(row);
            self.cursor_line = None;
            self.restore_cursor();
        }
    }

    /// Whether the List shows Todo-file order, the only order rows can move in (as in
    /// Electron): sorted by File and not grouped.
    pub(super) fn file_order(&self, selected: &WorkspaceSnapshot) -> bool {
        self.projection.sort(selected) == TodoSortOrder::File && !self.projection.grouped()
    }

    /// The shown Todo items' physical lines, in display order.
    fn displayed_lines(&self) -> Rc<[u32]> {
        self.projection
            .rows()
            .iter()
            .filter_map(|row| match row {
                Row::Item(index) => self.item_lines.get(*index).copied(),
                Row::Header { .. } => None,
            })
            .collect()
    }

    /// Option-Up/Down: moves the row under the cursor one displayed position. Outside
    /// Todo-file order it moves nothing and says why.
    fn move_cursor_row(
        app: &mut TuxedoApp,
        down: bool,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        let rows = app.list_view.projection.rows();
        let Some(Row::Item(index)) = app.list_view.cursor.and_then(|row| rows.get(row).copied())
        else {
            return;
        };
        let model = app.session.read(cx);
        let (Some(selected), Some(revision)) = (model.selected(), model.revision()) else {
            return;
        };
        if !app.list_view.file_order(selected) {
            return window.push_notification(Notification::info(REORDER_NOTICE), cx);
        }
        let Some(item) = selected.file.items.get(index) else {
            return;
        };
        let pickup = Pickup {
            target: todo_commands::target(selected, revision, item),
            displayed: app.list_view.displayed_lines(),
        };
        let from = app.list_view.cursor.unwrap_or_default();
        let to = if down { from + 1 } else { from.wrapping_sub(1) };
        Self::reorder(app, pickup, to, window, cx);
    }

    /// Moves the picked-up item to displayed position `to` through the queue, in Todo-file order
    /// only. A pickup from an older revision or another list (a refresh while dragging) moves
    /// nothing and says so. One move at a time; keys and drops during a move are ignored. The
    /// cursor follows the item once the move is written.
    fn reorder(
        app: &mut TuxedoApp,
        pickup: Pickup,
        to: usize,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        let this = &mut app.list_view;
        if this.moving.is_some() {
            return;
        }
        let model = app.session.read(cx);
        let (Some(selected), Some(revision)) = (model.selected(), model.revision()) else {
            return;
        };
        if !this.file_order(selected) {
            return;
        }
        let Pickup { target, displayed } = pickup;
        let current = selected.workspace.id == target.workspace_id
            && revision == target.revision
            && this.displayed_lines() == displayed;
        if !current {
            // No row is selected afterwards, so Space or Delete cannot act on another item.
            this.set_cursor(None);
            cx.notify();
            return window.push_notification(Notification::info(LIST_CHANGED_NOTICE), cx);
        }
        let from = displayed
            .iter()
            .position(|&line| line == target.line_number);
        let (Some(from), Some(&to_line)) = (from, displayed.get(to)) else {
            return;
        };
        if from == to {
            return;
        }
        let reply = Reply::default();
        let target_workspace = target.workspace_id.clone();
        let command = Command::Todo(TodoCommand::Reorder {
            target,
            displayed: displayed.to_vec(),
            to,
            reply: reply.clone(),
        });
        this.moving = Some(Moving {
            reply,
            workspace_id: target_workspace,
            row: to,
            line: to_line,
        });
        app.session
            .update(cx, |model, cx| model.enqueue(command, cx));
        cx.notify();
    }

    /// Ends a finished move, if its Workspace is still the one shown (`shown`). Only a written
    /// move moves the cursor: onto the item's new row (after the move it holds the physical line
    /// that was at `row`). Any other outcome (refused, failed, or uncertain until a recovery
    /// reread) clears the cursor, so no row is selected and Space, X, E, or Delete act on
    /// nothing until Up or Down picks a row again.
    fn follow_move(&mut self, shown: Option<&str>) {
        let Some(replied) = self.moving.as_ref().and_then(|moving| moving.reply.get()) else {
            return;
        };
        let moving = self.moving.take().expect("checked above");
        if shown != Some(moving.workspace_id.as_str()) {
            return;
        }
        if replied == Replied::Applied {
            self.cursor = Some(moving.row);
            self.cursor_line = Some(moving.line);
            self.restore_cursor();
            if let Some(row) = self.cursor {
                self.scroll.scroll_to_item(row, ScrollStrategy::Nearest);
            }
        } else {
            self.set_cursor(None);
        }
    }

    /// Screenshot mode: types `text` into quick add, caret at the end; a trailing `⏎` submits.
    #[cfg(feature = "screenshot")]
    pub(super) fn type_quick_add(
        app: &mut TuxedoApp,
        text: &str,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        let (text, submit) = match text.strip_suffix('⏎') {
            Some(text) => (text, true),
            None => (text, false),
        };
        app.list_view.quick_add.input.update(cx, |state, cx| {
            state.focus(window, cx);
            state.replace_all(text.to_owned(), window, cx);
        });
        if submit {
            Self::submit_quick_add(app, window, cx);
        }
    }

    #[cfg(test)]
    pub(super) fn quick_add_text(&self, cx: &App) -> String {
        self.quick_add.text(cx)
    }

    /// Shows the projection's query in the field after an edit elsewhere (Overview, Add
    /// filter, Clear, a Workspace change) rewrote it. Setting the field emits no change.
    pub(super) fn sync_query_field(&self, cx: &mut Context<TuxedoApp>) {
        let wanted = self.projection.query().to_owned();
        if self.query.read(cx).value().as_ref() == wanted {
            return;
        }
        let query = self.query.clone();
        let window = self.window;
        cx.defer(move |cx| {
            window
                .update(cx, |_, window, cx| {
                    query.update(cx, |state, cx| state.set_value(wanted, window, cx))
                })
                .ok();
        });
    }

    #[cfg(test)]
    pub(super) fn query_text(&self, cx: &App) -> String {
        self.query.read(cx).value().to_string()
    }

    /// The open popover's highlighted row.
    #[cfg(test)]
    pub(super) fn highlighted_row(&self, window: &Window, cx: &App) -> Option<usize> {
        let (word, offered) = self.popover(window, cx)?;
        Some(self.highlighted(&word, offered.len()))
    }

    #[cfg(test)]
    pub(super) fn query_state(&self) -> &Entity<InputState> {
        &self.query
    }

    #[cfg(test)]
    pub(super) fn apply_for_test(
        app: &mut TuxedoApp,
        edit: FilterEdit,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        Self::apply(app, edit, window, cx);
    }

    /// Cmd-F: puts the caret in the query field.
    pub(super) fn focus_query(&self, window: &mut Window, cx: &mut Context<TuxedoApp>) {
        self.query.update(cx, |state, cx| state.focus(window, cx));
    }

    /// Applies a control's edit. Query edits (Overview, Add filter, Clear) rewrite the field
    /// with `replace_all`, which keeps them in its undo history; the field's change then
    /// applies the query like typing does. Sort and grouping apply directly.
    fn apply(
        app: &mut TuxedoApp,
        edit: FilterEdit,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) {
        let this = &mut app.list_view;
        let current = this.projection.query();
        let next = match edit {
            FilterEdit::Completion(view) => {
                query_with_condition(current, &QueryCondition::Completion(view))
            }
            FilterEdit::Add(condition) => query_with_condition(current, &condition),
            FilterEdit::Clear => String::new(),
            FilterEdit::Sort(sort) => {
                this.projection.set_sort(sort);
                return app.session_changed(cx);
            }
            FilterEdit::Grouped(grouped) => {
                this.projection.set_grouped(grouped);
                return app.session_changed(cx);
            }
        };
        this.query
            .update(cx, |state, cx| state.replace_all(next, window, cx));
    }

    /// Whether the Item menu applies: the list itself has focus, its keyboard cursor rests on a
    /// Todo item, and no row is being edited.
    pub(super) fn item_menu_applies(&self, window: &Window) -> bool {
        self.editing.is_none()
            && self.list_focus.is_focused(window)
            && self
                .cursor
                .and_then(|row| self.projection.rows().get(row).copied())
                .is_some_and(|row| matches!(row, Row::Item(_)))
    }

    /// The projection, while the selected Workspace has Todo items to filter.
    pub(super) fn projection(
        &self,
        selected: Option<&WorkspaceSnapshot>,
    ) -> Option<&TodoProjection> {
        selected.filter(|s| !s.file.items.is_empty())?;
        Some(&self.projection)
    }

    /// The word at the caret and what it can complete to, while the field has focus and the
    /// popover was not dismissed.
    fn popover(&self, window: &Window, cx: &App) -> Option<(Range<usize>, Vec<Suggestion>)> {
        let state = self.query.read(cx);
        if self.completion.dismissed() || !state.focus_handle(cx).is_focused(window) {
            return None;
        }
        let text = state.value();
        let caret = text.floor_char_boundary(state.cursor());
        let word = query_word_at(&text, caret)?;
        let offered = query_ui::suggestions(&text[word.start..caret], &self.projection);
        (!offered.is_empty()).then_some((word, offered))
    }

    /// The highlighted row of the popover open on `word`, offering `len` suggestions.
    fn highlighted(&self, word: &Range<usize>, len: usize) -> usize {
        self.completion.highlighted(word, len)
    }

    /// Handles a popover key; `false` lets it through to the field while the popover is closed.
    fn on_popover_key(
        app: &mut TuxedoApp,
        key: CompletionKey,
        window: &mut Window,
        cx: &mut Context<TuxedoApp>,
    ) -> bool {
        let Some((word, offered)) = app.list_view.popover(window, cx) else {
            return false;
        };
        if let Some(index) = app.list_view.completion.key(key, word, offered.len()) {
            Self::accept(app, index, window, cx);
        }
        cx.notify();
        true
    }

    /// Puts suggestion `index` in place of the word at the caret, with the same rewrite
    /// rules as Overview and Add filter (`is:completed` drops `pri:` and `due:`), and leaves
    /// the caret after it. `replace_all` keeps the field's undo history.
    fn accept(app: &mut TuxedoApp, index: usize, window: &mut Window, cx: &mut Context<TuxedoApp>) {
        let Some((word, mut offered)) = app.list_view.popover(window, cx) else {
            return;
        };
        if index >= offered.len() {
            return;
        }
        let condition = offered.swap_remove(index).condition;
        let query = app.list_view.query.clone();
        let text = query.read(cx).value().to_string();
        let (next, caret) = query_with_condition_at(&text, word, &condition);
        query.update(cx, |state, cx| {
            state.replace_all(next, window, cx);
            state.set_selected_range(caret..caret, cx);
            state.focus(window, cx);
        });
        if app.list_view.query_changed(window, cx) {
            app.session_changed(cx);
        }
    }

    /// The query bar above the list: field, Add filter, error hint, readout, Sort and Group.
    fn render_query_bar(
        &self,
        session: &Entity<SessionModel>,
        selected: Option<&WorkspaceSnapshot>,
        window: &Window,
        p: &'static Palette,
        cx: &Context<TuxedoApp>,
    ) -> Option<AnyElement> {
        let selected = selected.filter(|s| !s.file.items.is_empty())?;
        let on_edit = on_edit(cx);
        let popover = self.popover(window, cx);
        let app = cx.entity().downgrade();
        let on_accept: OnAccept = Rc::new(move |index, window, cx| {
            app.update(cx, |app, cx| ListView::accept(app, index, window, cx))
                .ok();
        });
        let field = query_ui::render_field_row(
            &self.query,
            &self.projection,
            popover
                .as_ref()
                .map(|(word, offered)| (offered.as_slice(), self.highlighted(word, offered.len()))),
            on_accept,
            &on_edit,
            window.viewport_size().width < px(COMPACT_WINDOW_WIDTH),
            p,
        );
        // Capture phase: the popover sees these keys before the field, only while open.
        let field = completion_field::capture_keys(
            field,
            cx.entity().downgrade(),
            ListView::on_popover_key,
        );
        let error = self
            .projection
            .error()
            .map(|error| query_ui::render_error(self.projection.query(), error, p));
        Some(
            v_flex()
                .flex_shrink_0()
                .px_4()
                .pt_3()
                .pb_2()
                .gap_2()
                .border_b_1()
                .border_color(hex(p.border))
                .child(field)
                .children(error)
                .child(
                    // Wraps the Show deferred and Save view actions below the readout when
                    // the pane is too narrow for both, as at the 640 px minimum window width.
                    h_flex()
                        .items_start()
                        .flex_wrap()
                        .gap_x_3()
                        .gap_y_1()
                        .child(
                            div()
                                .flex_grow(1.)
                                .flex_shrink(1.)
                                .flex_basis(px(360.))
                                .min_w_0()
                                .child(query_ui::render_readout_row(
                                    &self.projection,
                                    self.projection.sort(selected),
                                    &on_edit,
                                    p,
                                )),
                        )
                        .child(saved_views_ui::render_toolbar(
                            session.clone(),
                            selected,
                            &self.projection,
                            p,
                            cx,
                        )),
                )
                .into_any_element(),
        )
    }

    /// The quick add line under the query bar, with its autocomplete panel and the reason
    /// its last line was refused.
    fn render_quick_add(
        &self,
        window: &Window,
        p: &'static Palette,
        cx: &Context<TuxedoApp>,
    ) -> AnyElement {
        let panel = self
            .quick_add
            .panel(&self.line_facets, local_today(), window, cx);
        let app = cx.entity().downgrade();
        let on_accept: OnAccept = Rc::new(move |index, window, cx| {
            app.update(cx, |app, cx| {
                let this = &mut app.list_view;
                this.quick_add
                    .accept(index, &this.line_facets, local_today(), window, cx);
                cx.notify();
            })
            .ok();
        });
        let saving = self.quick_add.reply.is_some();
        let field = Input::new(&self.quick_add.input)
            .aria_label("Quick add")
            .prefix(Icon::new(IconName::Plus).size_4())
            .suffix(
                div()
                    .text_xs()
                    .text_color(hex(p.muted_foreground))
                    .child(if saving { "Adding…" } else { "⌘N" }),
            );
        let field = completion_field::render(
            "quick-add",
            field,
            panel
                .as_ref()
                .map(|(offers, row)| (offers.as_slice(), *row)),
            on_accept,
            p,
        );
        let field = completion_field::capture_keys(
            completion_field::hold_history(
                div().flex_1().min_w_0().child(field),
                self.quick_add.saving_now(),
            ),
            cx.entity().downgrade(),
            |app: &mut TuxedoApp, key, window, cx| {
                ListView::on_line_key(app, LineKind::QuickAdd, key, window, cx)
            },
        );
        let date = self
            .quick_add
            .date
            .as_ref()
            .map(|d| (d.calendar.clone(), d.target));
        let field = h_flex().gap_1().child(field).child(row_editor::date_button(
            "quick-add-date",
            LineKind::QuickAdd,
            date.as_ref(),
            cx.entity().downgrade(),
            Rc::new(std::cell::Cell::new(None)),
            p,
        ));
        v_flex()
            .flex_shrink_0()
            .px_4()
            .py_2()
            .gap_1()
            .border_b_1()
            .border_color(hex(p.border))
            .child(field)
            .children(
                self.quick_add
                    .error
                    .map(|error| line_error("quick-add-error", error, p)),
            )
            .into_any_element()
    }

    /// The list's focus target and key context for the row cursor keys.
    fn render_list_shell(&self, list: AnyElement, cx: &Context<TuxedoApp>) -> AnyElement {
        div()
            .id("todo-list-shell")
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .key_context("TodoList")
            .track_focus(&self.list_focus)
            // Every press starts a new gesture: a row that is draggable for this press records
            // its pickup after this (rows handle the press later, in the bubble phase).
            .capture_any_mouse_down(cx.listener(|app, event: &MouseDownEvent, _, _| {
                if event.button == MouseButton::Left {
                    app.list_view.pressed = None;
                }
            }))
            // Row actions run only while the list itself has focus, never from a field or a
            // popup inside it.
            .on_action(cx.listener(|app, _: &CursorUp, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    app.list_view.move_cursor(false, cx)
                }
            }))
            .on_action(cx.listener(|app, _: &CursorDown, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    app.list_view.move_cursor(true, cx)
                }
            }))
            .on_action(cx.listener(|app, _: &EditRow, window, cx| {
                let row = app.list_view.cursor;
                if let Some(row) = row.filter(|_| app.list_view.list_focus.is_focused(window)) {
                    ListView::start_edit(app, row, window, cx);
                }
            }))
            .on_action(cx.listener(|app, _: &ToggleRow, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    ListView::toggle_cursor(app, cx)
                }
            }))
            .on_action(cx.listener(|app, _: &DeleteRow, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    ListView::confirm_delete(app, window, cx)
                }
            }))
            .on_action(cx.listener(|app, _: &MoveRowUp, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    ListView::move_cursor_row(app, false, window, cx)
                }
            }))
            .on_action(cx.listener(|app, _: &MoveRowDown, window, cx| {
                if app.list_view.list_focus.is_focused(window) {
                    ListView::move_cursor_row(app, true, window, cx)
                }
            }))
            .child(list)
            .into_any_element()
    }

    /// Whether `render` shows the list (its focus target included): a ready session with a
    /// Workspace selected.
    pub(super) fn shows_list(model: &SessionModel) -> bool {
        matches!(model.state(), SessionState::Ready(_)) && model.selected().is_some()
    }

    pub(super) fn render(
        &self,
        session: &Entity<SessionModel>,
        window: &Window,
        p: &'static Palette,
        cx: &Context<TuxedoApp>,
    ) -> AnyElement {
        // Each frame's popups record where they land again.
        self.guards.clear();
        let model = session.read(cx);
        let body = match (model.state(), model.selected()) {
            (SessionState::Restoring, _) => message(
                "Loading workspaces…",
                Some("Restoring your Workspace session.".into()),
                p,
            ),
            (SessionState::Unavailable(reason), _) => alert("Workspaces unavailable", reason, p),
            (SessionState::Ready(_), None) => match model.warning() {
                Some(warning) => alert("Workspace unavailable", warning, p),
                None if model.workspaces().is_empty() => message(
                    "No workspace open",
                    Some(
                        "No saved workspaces yet. Create one in Tuxedo to see its Todo items here."
                            .into(),
                    ),
                    p,
                ),
                None => message(
                    "No workspace open",
                    Some("Choose a Workspace in the sidebar to open its Todo file.".into()),
                    p,
                ),
            },
            // The list keeps its focus target without rows, so focus handed back to it (as a
            // dialog does after deleting the last shown item) stays inside the app's key context.
            (SessionState::Ready(_), Some(selected)) if selected.file.items.is_empty() => self
                .render_list_shell(
                v_flex()
                    .flex_1()
                    .items_center()
                    .child(message(
                        "No valid Todo items",
                        Some(
                            "This Todo file did not contain any parsed Todo items. Add one above."
                                .into(),
                        ),
                        p,
                    ))
                    .into_any_element(),
                cx,
            ),
            (SessionState::Ready(_), Some(_)) if self.projection.shown() == 0 => self
                .render_list_shell(
                    query_ui::render_no_matches(&self.projection, &on_edit(cx), p),
                    cx,
                ),
            (SessionState::Ready(_), Some(selected)) => self.render_list_shell(
                render_list(
                    session.clone(),
                    &selected.workspace.id,
                    self.projection.rows(),
                    ListRows {
                        edit: self.row_edit(window, cx),
                        cursor: self.cursor.filter(|_| self.list_focus.is_focused(window)),
                        draggable: self.file_order(selected) && self.editing.is_none(),
                        displayed: self.displayed_lines(),
                        app: cx.entity().downgrade(),
                        scroll: self.scroll.clone(),
                    },
                    local_today(),
                    p,
                ),
                cx,
            ),
        };

        v_flex()
            .flex_1()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .children(self.render_query_bar(session, model.selected(), window, p, cx))
            .when(model.selected().is_some(), |main| {
                main.child(self.render_quick_add(window, p, cx))
            })
            .child(body)
            .when_some(model.selected(), |main, selected| {
                main.child(render_status_bar(selected, p))
            })
            .into_any_element()
    }
}

/// What rows need from the List view each frame: the editing row, the keyboard cursor (while
/// the list has focus), and the view for row clicks.
struct ListRows {
    edit: Option<RowEdit>,
    cursor: Option<usize>,
    /// Rows drag to reorder only in Todo-file order and while no row is edited.
    draggable: bool,
    /// The shown Todo items' physical lines, which a drag captures at pickup.
    displayed: Rc<[u32]>,
    app: WeakEntity<TuxedoApp>,
    scroll: UniformListScrollHandle,
}

/// Rows read the Todo items through the session handle, so nothing is cloned per frame.
/// The element id is scoped to the Workspace so each one gets its own scroll state. The
/// editing row draws its retained input in the row's own fixed-height slot.
fn render_list(
    session: Entity<SessionModel>,
    workspace_id: &str,
    rows: Rc<[Row]>,
    list: ListRows,
    today: TodoDate,
    p: &'static Palette,
) -> AnyElement {
    let scroll = list.scroll.clone();
    uniform_list(
        SharedString::from(format!("todo-list:{workspace_id}")),
        rows.len(),
        move |range, window, cx| {
            let compact = window.viewport_size().width < px(COMPACT_WINDOW_WIDTH);
            let model = session.read(cx);
            let (Some(selected), Some(revision)) = (model.selected(), model.revision()) else {
                return Vec::new();
            };
            range
                .filter_map(|row| {
                    let index = match *rows.get(row)? {
                        Row::Header { kind, count } => {
                            return Some(query_ui::render_group_header(kind, count, p));
                        }
                        Row::Item(index) => index,
                    };
                    if let Some(edit) = list.edit.as_ref().filter(|edit| edit.row == row) {
                        return Some(edit.render(p));
                    }
                    let item = selected.file.items.get(index)?;
                    let command = Command::Todo(TodoCommand::Complete {
                        target: todo_commands::target(selected, revision, item),
                        completed: !item.completed,
                    });
                    let toggle = session.clone();
                    let on_toggle = move |_: &ClickEvent, _: &mut Window, cx: &mut App| {
                        // The row's double-click-to-edit must not see checkbox clicks.
                        cx.stop_propagation();
                        toggle.update(cx, |model, cx| model.enqueue(command.clone(), cx));
                    };
                    let rendered = todo_row::render(index, item, today, compact, on_toggle, p);
                    let shell = row_shell(row, rendered, list.cursor == Some(row), &list.app, p);
                    let pickup = Pickup {
                        target: todo_commands::target(selected, revision, item),
                        displayed: list.displayed.clone(),
                    };
                    let dragged = DraggedRow {
                        row,
                        target: pickup.target.clone(),
                        text: item.raw.clone().into(),
                        colors: (hex(p.popover), hex(p.foreground), hex(p.primary)),
                    };
                    Some(
                        if list.draggable {
                            drag_reorder(shell, dragged, pickup, &list.app, p)
                        } else {
                            shell
                        }
                        .into_any_element(),
                    )
                })
                .collect()
        },
    )
    .track_scroll(&scroll)
    .flex_1()
    .min_h(px(ROW_HEIGHT))
    .into_any_element()
}

/// A row's click target: a click puts the keyboard cursor on it and focuses the list, and a
/// double-click (outside the checkbox) edits it in place.
fn row_shell(
    row: usize,
    rendered: AnyElement,
    cursor: bool,
    app: &WeakEntity<TuxedoApp>,
    p: &Palette,
) -> Stateful<Div> {
    let (select, edit) = (app.clone(), app.clone());
    div()
        .id(("todo-row-shell", row))
        .when(cursor, |shell| shell.bg(hex(p.primary).opacity(0.08)))
        .on_mouse_down(MouseButton::Left, move |_, window, cx| {
            select
                .update(cx, |app, cx| {
                    app.list_view.set_cursor(Some(row));
                    window.focus(&app.list_view.list_focus, cx);
                    cx.notify();
                })
                .ok();
        })
        .on_click(move |event, window, cx| {
            if event.click_count() == 2 {
                edit.update(cx, |app, cx| ListView::start_edit(app, row, window, cx))
                    .ok();
            }
        })
        .child(rendered)
}

/// A move in flight: its Workspace, and where the item lands if it is written.
struct Moving {
    reply: Reply,
    workspace_id: String,
    row: usize,
    line: u32,
}

/// A move's expectations, captured when the row is picked up: the item and the list it moved
/// in.
#[derive(Clone)]
struct Pickup {
    target: TodoTarget,
    displayed: Rc<[u32]>,
}

/// A row picked up to reorder, and its drag preview: the row's line, as typed.
#[derive(Clone)]
struct DraggedRow {
    row: usize,
    /// The dragged item, which a drop matches against the pickup.
    target: TodoTarget,
    text: SharedString,
    colors: (Hsla, Hsla, Hsla),
}

impl Render for DraggedRow {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let (background, foreground, border) = self.colors;
        div()
            .max_w(px(420.))
            .px_2()
            .py_1()
            .rounded(px(6.))
            .border_1()
            .border_color(border)
            .bg(background)
            .shadow_md()
            .text_sm()
            .text_color(foreground)
            .font_family(crate::theme::MONO_FONT)
            .truncate()
            .child(self.text.clone())
    }
}

/// Drag reordering of one row: a row dropped on another takes that row's displayed position,
/// marked while dragging by a line on the edge it lands at.
fn drag_reorder(
    shell: Stateful<Div>,
    dragged: DraggedRow,
    pickup: Pickup,
    app: &WeakEntity<TuxedoApp>,
    p: &Palette,
) -> Stateful<Div> {
    let row = dragged.row;
    let marker = hex(p.primary);
    let (press, app) = (app.clone(), app.clone());
    shell
        .on_mouse_down(MouseButton::Left, move |_, _, cx| {
            press
                .update(cx, |app, _| app.list_view.pressed = Some(pickup.clone()))
                .ok();
        })
        .on_drag(dragged, |dragged, _, _, cx| cx.new(|_| dragged.clone()))
        .drag_over::<DraggedRow>(move |style, dragged, _, _| {
            // An inset shadow draws the line without changing the row's height.
            let edge = match dragged.row.cmp(&row) {
                std::cmp::Ordering::Less => px(-2.),
                std::cmp::Ordering::Greater => px(2.),
                std::cmp::Ordering::Equal => return style,
            };
            style.shadow(vec![BoxShadow::new(px(0.), edge, marker).inset()])
        })
        .on_drop(move |dragged: &DraggedRow, window, cx| {
            app.update(cx, |app, cx| {
                // Only the item pressed in this gesture moves, and only if it is the one dragged.
                match app.list_view.pressed.take() {
                    Some(pickup) if pickup.target == dragged.target => {
                        ListView::reorder(app, pickup, row, window, cx)
                    }
                    _ => {
                        app.list_view.set_cursor(None);
                        cx.notify();
                        window.push_notification(Notification::info(LIST_CHANGED_NOTICE), cx);
                    }
                }
            })
            .ok();
        })
}

/// Applies a Saved view: its Query replaces the field's text, as one step of its undo history,
/// and applies like typing does.
pub(super) fn on_apply_query(cx: &Context<TuxedoApp>) -> saved_views_ui::OnApply {
    let app = cx.entity().downgrade();
    Rc::new(move |query, window, cx| {
        app.update(cx, |app, cx| {
            app.list_view
                .query
                .update(cx, |state, cx| state.replace_all(query, window, cx))
        })
        .ok();
    })
}

/// Routes a query control's edit to the List view, then recomputes the projection.
pub(super) fn on_edit(cx: &Context<TuxedoApp>) -> OnEdit {
    let app = cx.entity().downgrade();
    Rc::new(move |edit, window, cx| {
        app.update(cx, |app, cx| ListView::apply(app, edit, window, cx))
            .ok();
    })
}

/// Why a typed line was refused.
fn line_error(id: &'static str, error: &str, p: &Palette) -> impl IntoElement {
    h_flex()
        .id(id)
        .gap_1p5()
        .text_xs()
        .text_color(hex(p.destructive))
        .child(
            Icon::new(IconName::TriangleAlert)
                .size_3p5()
                .flex_shrink_0(),
        )
        .child(error.to_owned())
}

fn render_status_bar(selected: &WorkspaceSnapshot, p: &Palette) -> impl IntoElement {
    let summary = selected.summary;
    let file_name = selected
        .file
        .path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut parts = vec![
        format!("Workspace: {}", selected.workspace.name),
        format!("Todo file: {file_name}"),
        format!("{} parsed", summary.total),
        format!("{} completed", summary.completed),
        format!("{} pending", summary.open),
    ];
    if summary.skipped > 0 {
        let plural = if summary.skipped == 1 { "" } else { "s" };
        parts.push(format!("{} skipped line{plural}", summary.skipped));
    }
    h_flex()
        .h_8()
        .flex_shrink_0()
        .px_4()
        .gap_2()
        .overflow_hidden()
        .border_t_1()
        .border_color(hex(p.border))
        .bg(hex(p.background))
        .text_size(px(11.))
        .text_color(hex(p.muted_foreground))
        .child(div().truncate().child(parts.join("  ·  ")))
}

fn message(title: &'static str, description: Option<SharedString>, p: &Palette) -> AnyElement {
    v_flex()
        .flex_1()
        .items_center()
        .justify_center()
        .gap_2()
        .p_6()
        .child(
            Icon::new(IconName::FileText)
                .size_6()
                .text_color(hex(p.muted_foreground)),
        )
        .child(div().text_lg().font_weight(FontWeight::MEDIUM).child(title))
        .children(description.map(|d| div().text_sm().text_color(hex(p.muted_foreground)).child(d)))
        .into_any_element()
}

fn alert(title: &'static str, description: &str, p: &Palette) -> AnyElement {
    v_flex()
        .flex_1()
        .items_center()
        .justify_center()
        .p_6()
        .child(
            v_flex()
                .max_w(px(480.))
                .gap_1()
                .p_4()
                .rounded(px(10.))
                .border_1()
                .border_color(hex(p.border))
                .child(
                    h_flex()
                        .gap_2()
                        .text_color(hex(p.destructive))
                        .child(Icon::new(IconName::TriangleAlert).size_4())
                        .child(div().text_sm().font_weight(FontWeight::MEDIUM).child(title)),
                )
                .child(
                    div()
                        .text_sm()
                        .text_color(hex(p.muted_foreground))
                        .child(description.to_owned()),
                ),
        )
        .into_any_element()
}

#[cfg(test)]
mod tests {
    // Explicit imports: a glob of gpui would shadow the built-in `#[test]` the macro expands to.
    use gpui_kit::component::input::Undo;
    use gpui_kit::{
        point, px, AppContext as _, ClipboardItem, Entity, EntityInputHandler as _, Keystroke,
        Modifiers, MouseButton, MouseDownEvent, MouseUpEvent, Pixels, Point, ScrollDelta,
        ScrollEvent, TestAppContext, VisualTestContext,
    };
    use tuxedo_core::{CompletionView, TodoSortOrder};

    use super::super::row_editor::LineKind;
    use super::ListView;
    use crate::observation::DEBOUNCE;
    use crate::query_ui::FilterEdit;
    use gpui_kit::base::Root;
    use gpui_kit::component::dialog::ANIMATION_DURATION;
    use gpui_kit::component::WindowExt as _;

    use super::super::TuxedoApp;
    use crate::command_queue::{Command, Release};
    use crate::model::tests::{catalogue, injected_watch, observed, Watches};
    use crate::todo_commands::local_today;

    /// The app in a window whose root hosts dialogs, showing Workspace A with `contents`.
    fn app_window<'a>(
        name: &str,
        contents: &str,
        cx: &'a mut TestAppContext,
    ) -> (
        Entity<TuxedoApp>,
        std::path::PathBuf,
        &'a mut VisualTestContext,
    ) {
        let (app, todo, _, cx) = observed_app_window(name, contents, cx);
        (app, todo, cx)
    }

    /// `app_window` whose Todo-file observation signals only when the test says so.
    fn observed_app_window<'a>(
        name: &str,
        contents: &str,
        cx: &'a mut TestAppContext,
    ) -> (
        Entity<TuxedoApp>,
        std::path::PathBuf,
        Watches,
        &'a mut VisualTestContext,
    ) {
        cx.update(gpui_kit::init);
        cx.update(crate::app::bind_keys);
        let path = catalogue(name);
        let todo = path.with_file_name("A.txt");
        std::fs::write(&todo, contents).unwrap();
        let (watch, watches) = injected_watch(cx);
        let session = observed(&path, watch, cx);
        let mut app = None;
        let (_, cx) = cx.add_window_view(|window, cx| {
            crate::theme::init(window, cx);
            let view = cx.new(|cx| TuxedoApp::with_session(session.clone(), window, cx));
            app = Some(view.clone());
            Root::new(view, window, cx)
        });
        cx.run_until_parked();
        (app.unwrap(), todo, watches, cx)
    }

    #[gpui_kit::test]
    fn quick_add_appends_the_typed_line_and_keeps_a_refused_one(cx: &mut TestAppContext) {
        let (app, todo, cx) = app_window("quick-add", "First +Home\n", cx);
        let text = |cx: &mut VisualTestContext| {
            app.read_with(cx, |app, cx| app.list_view.quick_add_text(cx))
        };

        // Cmd-N from a text field types nothing and moves nowhere; from the window it focuses
        // quick add. Autocomplete offers the file's Project, and Tab takes it.
        cx.simulate_keystrokes("cmd-f cmd-n");
        cx.simulate_input("x");
        assert_eq!(text(cx), "");
        app.update_in(cx, |app, window, cx| window.focus(&app.focus_handle, cx));
        cx.simulate_keystrokes("cmd-n");
        cx.simulate_input("Buy milk +H");
        cx.simulate_keystrokes("tab");
        cx.simulate_input("due:2026-11-10");
        assert_eq!(text(cx), "Buy milk +Home due:2026-11-10");

        // Enter appends the line with today's Creation date; the field empties. The app reads
        // the clock while Enter runs, so either day around it is that day across midnight.
        let before = local_today();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        let after = local_today();
        let saved = std::fs::read_to_string(&todo).unwrap();
        assert!(
            [before, after]
                .iter()
                .any(|day| saved == format!("First +Home\n{day} Buy milk +Home due:2026-11-10\n")),
            "{saved:?}"
        );
        assert_eq!(text(cx), "");

        // The space autocomplete leaves for a next word is not part of the saved line.
        cx.simulate_input("Call +H");
        cx.simulate_keystrokes("tab");
        assert_eq!(text(cx), "Call +Home ");
        let before = local_today();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        let after = local_today();
        let last = std::fs::read_to_string(&todo).unwrap();
        assert!(
            [before, after]
                .iter()
                .any(|day| last.ends_with(&format!("{day} Call +Home\n"))),
            "{last:?}"
        );

        // A refused line stays with its reason and writes nothing; Escape clears the field.
        cx.simulate_input("2026-02-30 Bad");
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        let error = app.read_with(cx, |app, _| app.list_view.quick_add.error);
        assert_eq!(error, Some("Use a valid date in YYYY-MM-DD format."));
        assert_eq!(text(cx), "2026-02-30 Bad");
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert_eq!(text(cx), "");
        assert_eq!(std::fs::read_to_string(&todo).unwrap().lines().count(), 3);

        // Escape during an IME composition only ends the composition; the draft stays.
        cx.simulate_input("Draft ");
        app.update_in(cx, |app, window, cx| {
            app.list_view.quick_add.input.update(cx, |state, cx| {
                state.replace_and_mark_text_in_range(None, "か", None, window, cx)
            })
        });
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert!(text(cx).starts_with("Draft "), "{:?}", text(cx));

        // A refused save keeps the draft with its undo history: Undo still reverts the
        // overwrite that made it.
        let draft = text(cx);
        cx.simulate_keystrokes("cmd-a");
        cx.simulate_input("Stale line");
        let outside = format!("{}Outside\n", std::fs::read_to_string(&todo).unwrap());
        std::fs::write(&todo, &outside).unwrap();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), outside);
        assert_eq!(text(cx), "Stale line");
        cx.simulate_keystrokes("cmd-z cmd-z");
        cx.run_until_parked();
        assert_eq!(text(cx), draft);

        // While a save waits behind another command, Undo and Redo stop at the field: a
        // replayed step would bypass the held text, and could leave the caret inside a
        // character. The Edit menu's Undo, dispatched against the frame drawn before the
        // submit, stops there too. Once the save is refused, the draft and its history are
        // intact.
        let session = app.read_with(cx, |app, _| app.session.clone());
        cx.simulate_keystrokes("cmd-a backspace");
        cx.simulate_input("a");
        cx.write_to_clipboard(ClipboardItem::new_string("é".into()));
        cx.simulate_keystrokes("cmd-a cmd-v");
        assert_eq!(text(cx), "é");
        let (release, held) = async_channel::bounded(1);
        session.update(cx, |model, cx| {
            model.enqueue(Command::HeldUntil(Release(held)), cx)
        });
        let outside = format!("{}Outside again\n", std::fs::read_to_string(&todo).unwrap());
        std::fs::write(&todo, &outside).unwrap();
        cx.update(|window, cx| {
            window.dispatch_keystroke(Keystroke::parse("enter").unwrap(), cx);
            window.dispatch_action(Box::new(Undo), cx);
        });
        assert_eq!(text(cx), "é");
        cx.simulate_keystrokes("cmd-z cmd-shift-z cmd-z");
        assert_eq!(text(cx), "é");
        release.try_send(()).unwrap();
        cx.run_until_parked();
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), outside);
        assert_eq!(text(cx), "é");
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(text(cx), "a");

        // While the save waits behind another command the line holds its text, so its reply
        // can never clear text typed after submitting.
        cx.simulate_keystrokes("cmd-a backspace");
        cx.simulate_input("Held line");
        session.update(cx, |model, cx| model.enqueue(Command::Held, cx));
        cx.simulate_keystrokes("enter");
        cx.simulate_input(" more");
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert_eq!(text(cx), "Held line");
    }

    /// Advances the test clock by `ms` and runs what became due.
    fn wait(ms: u64, cx: &mut VisualTestContext) {
        cx.executor()
            .advance_clock(std::time::Duration::from_millis(ms));
        cx.run_until_parked();
    }

    fn double_click(position: Point<Pixels>, cx: &mut VisualTestContext) {
        for click_count in [1, 2] {
            let (button, modifiers) = (MouseButton::Left, Modifiers::default());
            cx.simulate_event(MouseDownEvent {
                button,
                position,
                modifiers,
                click_count,
                first_mouse: false,
            });
            cx.simulate_event(MouseUpEvent {
                button,
                position,
                modifiers,
                click_count,
            });
        }
        cx.run_until_parked();
    }

    #[gpui_kit::test]
    fn a_row_edits_in_place_as_its_line_and_escape_restores_it(cx: &mut TestAppContext) {
        // Enough rows that the list virtualizes and scrolls.
        let filler: String = (3..=60).map(|n| format!("Filler {n}\r\n")).collect();
        let initial = format!("First\r\nSecond\r\n{filler}");
        let (app, todo, watches, cx) = observed_app_window("row-edit", &initial, cx);
        let disk = || std::fs::read_to_string(&todo).unwrap();
        let editing = |cx: &mut VisualTestContext| {
            app.read_with(cx, |app, cx| {
                let edit = app.list_view.editing.as_ref()?;
                Some((edit.row, edit.field.text(cx)))
            })
        };
        let row_point = |index: usize, cx: &mut VisualTestContext| {
            cx.debug_bounds(Box::leak(format!("todo-checkbox-{index}").into_boxed_str()))
                .unwrap()
                .center()
                + point(px(200.), px(0.))
        };

        // The checkbox completes; it never starts an edit.
        let checkbox = cx.debug_bounds("todo-checkbox-1").unwrap().center();
        double_click(checkbox, cx);
        assert_eq!(editing(cx), None);
        std::fs::write(&todo, &initial).unwrap();
        cx.run_until_parked();

        // Double-click the rest of the row: it becomes its exact raw line, in its own slot.
        double_click(row_point(0, cx), cx);
        assert_eq!(editing(cx), Some((0, "First".to_owned())));
        assert!(cx.debug_bounds("todo-edit-row").is_some());

        // Escape restores the row and writes nothing.
        cx.simulate_input(" changed");
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert_eq!(editing(cx), None);
        assert_eq!(disk(), initial);

        // From the keyboard (the cancelled row keeps the cursor): Down and E edit the next row,
        // Up and Enter the first.
        cx.simulate_keystrokes("down e");
        assert_eq!(editing(cx), Some((1, "Second".to_owned())));
        cx.simulate_keystrokes("escape up enter");
        assert_eq!(editing(cx), Some((0, "First".to_owned())));
        cx.simulate_keystrokes("escape down enter");
        assert_eq!(editing(cx), Some((1, "Second".to_owned())));

        // A click in the date helper's calendar leaves focus in the line: Space types (it does
        // not complete the item), the first Escape closes only the helper.
        app.update_in(cx, |app, window, cx| {
            ListView::toggle_date(app, LineKind::Row, window, cx)
        });
        cx.run_until_parked();
        let calendar = cx.debug_bounds("row-date-calendar").unwrap();
        cx.simulate_click(calendar.origin + point(px(4.), px(4.)), Modifiers::none());
        cx.run_until_parked();
        let (helper, focused) = app.update_in(cx, |app, window, cx| {
            let field = &app.list_view.editing.as_ref().unwrap().field;
            (field.date.is_some(), field.focused(window, cx))
        });
        assert!(helper && focused, "the calendar never takes focus");
        cx.simulate_keystrokes("space");
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        let helper = app.read_with(cx, |app, _| {
            app.list_view
                .editing
                .as_ref()
                .map(|edit| edit.field.date.is_some())
        });
        assert_eq!(helper, Some(false));
        assert_eq!(editing(cx), Some((1, "Second ".to_owned())));
        assert_eq!(disk(), initial, "nothing completed or saved");

        // Enter replaces only that line, keeping its ending.
        cx.simulate_input("+Home due:2026-11-10");
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(editing(cx), None);
        assert_eq!(
            disk(),
            format!("First\r\nSecond +Home due:2026-11-10\r\n{filler}")
        );
        let undo = app.read_with(cx, |app, cx| {
            app.session.read(cx).undo_label().map(str::to_owned)
        });
        assert_eq!(undo.as_deref(), Some("Undo edit"));

        // Scrolled out of view and back, the editing row keeps its draft and the keyboard:
        // Cmd-Z undoes typing, never the Todo-file change before it.
        double_click(row_point(0, cx), cx);
        cx.simulate_input(" draft");
        let position = row_point(3, cx);
        let saved = disk();
        for dy in [-1500., 1500.] {
            cx.simulate_event(ScrollEvent {
                position,
                delta: ScrollDelta::Pixels(point(px(0.), px(dy))),
                ..Default::default()
            });
            cx.run_until_parked();
        }
        assert!(cx.debug_bounds("todo-edit-row").is_some(), "scrolled back");
        assert_eq!(editing(cx), Some((0, "First draft".to_owned())));
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(editing(cx), Some((0, "First".to_owned())));
        assert_eq!(disk(), saved);

        // Scrolled out of view, the editing row still ends on a click elsewhere, unsaved.
        cx.simulate_event(ScrollEvent {
            position,
            delta: ScrollDelta::Pixels(point(px(0.), px(-1500.))),
            ..Default::default()
        });
        cx.run_until_parked();
        assert!(cx.debug_bounds("todo-edit-row").is_none(), "scrolled out");
        let elsewhere = row_point(55, cx);
        cx.simulate_click(elsewhere, Modifiers::none());
        cx.run_until_parked();
        assert_eq!(editing(cx), None);
        assert!(disk().starts_with("First\r\n"));

        // Scrolled out of view when the Todo file vanishes, the edit ends with the list it
        // would give focus back to: the app root takes focus, so app shortcuts keep working.
        let scroll = |dy: f32, cx: &mut VisualTestContext| {
            cx.simulate_event(ScrollEvent {
                position,
                delta: ScrollDelta::Pixels(point(px(0.), px(dy))),
                ..Default::default()
            });
            cx.run_until_parked();
        };
        scroll(1500., cx);
        double_click(row_point(0, cx), cx);
        scroll(-1500., cx);
        assert!(cx.debug_bounds("todo-edit-row").is_none(), "scrolled out");
        assert!(editing(cx).is_some());
        std::fs::remove_file(&todo).unwrap();
        for _ in 0..2 {
            let _ = watches.lock().unwrap()[0].1.try_send(());
            wait(DEBOUNCE.as_millis() as u64, cx);
        }
        let shown = app.read_with(cx, |app, cx| app.session.read(cx).selected().is_some());
        assert!(!shown, "the Empty state");
        assert_eq!(editing(cx), None);
        wait(1000, cx);
        let root_focused = app.update_in(cx, |app, window, _| app.focus_handle.is_focused(window));
        assert!(root_focused, "the app root holds focus");
    }

    #[gpui_kit::test]
    fn the_row_cursor_never_rests_on_a_group_header(cx: &mut TestAppContext) {
        let today = local_today();
        let contents = format!("A due:{today}\nB due:{today}\nC due:2099-01-01\n");
        let (app, _todo, cx) = app_window("grouped-cursor", &contents, cx);
        for edit in [
            FilterEdit::Completion(CompletionView::Open),
            FilterEdit::Grouped(true),
        ] {
            app.update_in(cx, |app, window, cx| {
                ListView::apply_for_test(app, edit, window, cx)
            });
            cx.run_until_parked();
        }
        // Today, A, B, Upcoming, C: the cursor on B, then Space completes B, which leaves the
        // open view; the Upcoming header takes its row, and the cursor moves on to C.
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("down down");
        let cursor = app.read_with(cx, |app, _| app.list_view.cursor);
        assert_eq!(cursor, Some(2));
        cx.simulate_keystrokes("space");
        cx.run_until_parked();
        let (cursor, line) = app.read_with(cx, |app, _| {
            (app.list_view.cursor, app.list_view.cursor_line)
        });
        assert_eq!((cursor, line), (Some(3), Some(3)), "on C, line 3");
    }

    #[gpui_kit::test]
    fn delete_asks_first_then_moves_the_cursor_to_the_nearest_remaining_row(
        cx: &mut TestAppContext,
    ) {
        // Sorted by Due: B (line 2), C (line 3), A (line 1), D (line 4).
        let contents = "A due:2030-01-03\nB due:2030-01-01\nC due:2030-01-02\nD due:2030-01-04\n";
        let (app, todo, watches, cx) = observed_app_window("delete-row", contents, cx);
        app.update_in(cx, |app, window, cx| {
            ListView::apply_for_test(app, FilterEdit::Sort(TodoSortOrder::Due), window, cx);
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.run_until_parked();
        let disk = || std::fs::read_to_string(&todo).unwrap();
        cx.simulate_keystrokes("down down backspace");
        cx.run_until_parked();
        cx.simulate_keystrokes("escape");
        cx.run_until_parked();
        assert_eq!(disk(), contents, "cancelled");

        cx.simulate_keystrokes("delete");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(
            disk(),
            "A due:2030-01-03\nB due:2030-01-01\nD due:2030-01-04\n"
        );
        // The lines after C shifted, so line 3 is now D: the cursor follows rows, landing on A.
        let cursor = app.read_with(cx, |app, _| {
            (app.list_view.cursor, app.list_view.cursor_line)
        });
        assert_eq!(cursor, (Some(1), Some(1)), "on A, line 1");
        // The dialog hands focus back to the list once its exit transition ends, before the
        // app root's fallback would take it.
        cx.executor().advance_clock(*ANIMATION_DURATION);
        cx.run_until_parked();
        cx.executor()
            .advance_clock(std::time::Duration::from_secs(1));
        cx.run_until_parked();
        let focused = app.update_in(cx, |app, window, _| {
            app.list_view.list_focus.is_focused(window)
        });
        assert!(focused, "the list keeps the keyboard");

        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(disk(), contents, "Undo last change restores it");

        // Deleting the last shown row leaves no rows; focus still returns inside the app, so
        // Cmd-Z keeps working through the keymap.
        app.update_in(cx, |app, window, cx| {
            let query = app.list_view.query.clone();
            query.update(cx, |state, cx| state.replace_all("C", window, cx));
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("down delete");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        cx.executor()
            .advance_clock(std::time::Duration::from_secs(1));
        cx.run_until_parked();
        assert_eq!(
            disk(),
            "A due:2030-01-03\nB due:2030-01-01\nD due:2030-01-04\n"
        );
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(disk(), contents, "Undo after the last shown row");

        // Two deletions in a row: the first dialog's wait for focus never acts while the
        // second dialog closes, which hands focus back to the list itself.
        let list_focused = |cx: &mut VisualTestContext| {
            app.update_in(cx, |app, window, _| {
                app.list_view.list_focus.is_focused(window)
            })
        };
        app.update_in(cx, |app, window, cx| {
            let query = app.list_view.query.clone();
            query.update(cx, |state, cx| state.replace_all("", window, cx));
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("down delete");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        wait(300, cx);
        assert!(list_focused(cx), "the first dialog gave focus back");
        wait(100, cx);
        cx.simulate_keystrokes("delete");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(disk().lines().count(), 2, "both deleted");
        wait(100, cx);
        wait(300, cx);
        assert!(list_focused(cx), "the second dialog gave focus back");
        wait(1000, cx);
        assert!(list_focused(cx), "and the list keeps it");

        // Confirming once the Todo file vanished (observed as the Empty state while the dialog
        // was open): the list the dialog gives focus back to is gone, so the app root takes
        // focus and app shortcuts keep working.
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("delete");
        cx.run_until_parked();
        let asking = cx.update(|window, cx| window.has_active_dialog(cx));
        assert!(asking, "the delete dialog is open");
        std::fs::remove_file(&todo).unwrap();
        for _ in 0..2 {
            let _ = watches.lock().unwrap()[0].1.try_send(());
            wait(DEBOUNCE.as_millis() as u64, cx);
        }
        let shown = app.read_with(cx, |app, cx| app.session.read(cx).selected().is_some());
        assert!(!shown, "the Empty state");
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        wait(1000, cx);
        let root_focused = app.update_in(cx, |app, window, _| app.focus_handle.is_focused(window));
        assert!(root_focused, "the app root holds focus");
    }

    #[gpui_kit::test]
    fn rows_move_by_keyboard_and_drag_in_file_order_only(cx: &mut TestAppContext) {
        // The completed item stays hidden in its position.
        let initial = "A\n\nx 2026-01-01 Done\nB\nC\n";
        let (app, todo, cx) = app_window("reorder", initial, cx);
        let disk = || std::fs::read_to_string(&todo).unwrap();
        let apply = |edit: FilterEdit, cx: &mut VisualTestContext| {
            app.update_in(cx, |app, window, cx| {
                ListView::apply_for_test(app, edit, window, cx)
            });
            cx.run_until_parked();
        };
        let cursor = |cx: &mut VisualTestContext| {
            app.read_with(cx, |app, _| {
                (app.list_view.cursor, app.list_view.cursor_line)
            })
        };
        apply(FilterEdit::Completion(CompletionView::Open), cx);
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });

        // Option-Down twice: A moves past B, then C, and the cursor goes with it.
        cx.simulate_keystrokes("down alt-down");
        cx.run_until_parked();
        assert_eq!(disk(), "B\n\nx 2026-01-01 Done\nA\nC\n");
        assert_eq!(cursor(cx), (Some(1), Some(4)));
        cx.simulate_keystrokes("alt-down alt-down");
        cx.run_until_parked();
        assert_eq!(
            disk(),
            "B\n\nx 2026-01-01 Done\nC\nA\n",
            "the last row stays"
        );
        assert_eq!(cursor(cx), (Some(2), Some(5)));

        // A move that wrote nothing clears the cursor, so Space then changes nothing.
        let unselected = |contents: &str, cx: &mut VisualTestContext| {
            assert_eq!(cursor(cx), (None, None), "no row selected");
            cx.simulate_keystrokes("space");
            cx.run_until_parked();
            assert_eq!(disk(), contents);
        };
        let appended = "B\n\nx 2026-01-01 Done\nC\nA\nD\n";
        std::fs::write(&todo, appended).unwrap();
        cx.simulate_keystrokes("alt-up");
        cx.run_until_parked();
        assert_eq!(disk(), appended);
        unselected(appended, cx);

        // Drag A (item 3) onto B (item 0): A takes B's position.
        let row = |index: usize, cx: &mut VisualTestContext| {
            cx.debug_bounds(Box::leak(format!("todo-checkbox-{index}").into_boxed_str()))
                .unwrap()
                .center()
                + point(px(200.), px(0.))
        };
        let pick_up = |from: Point<Pixels>, cx: &mut VisualTestContext| {
            cx.simulate_mouse_down(from, MouseButton::Left, Modifiers::none());
            let nudge = from + point(px(0.), px(-10.));
            cx.simulate_mouse_move(nudge, MouseButton::Left, Modifiers::none());
        };
        let drop = |to: Point<Pixels>, cx: &mut VisualTestContext| {
            cx.simulate_mouse_move(to, MouseButton::Left, Modifiers::none());
            cx.simulate_mouse_up(to, MouseButton::Left, Modifiers::none());
            cx.run_until_parked();
        };
        let drag = |from: Point<Pixels>, to: Point<Pixels>, cx: &mut VisualTestContext| {
            pick_up(from, cx);
            drop(to, cx);
        };
        drag(row(3, cx), row(0, cx), cx);
        let moved = "A\n\nx 2026-01-01 Done\nB\nC\nD\n";
        assert_eq!(disk(), moved);
        assert_eq!(cursor(cx), (Some(0), Some(1)));

        // A refresh, simulated by a command refused against the externally changed file.
        let refresh = |contents: &str, cx: &mut VisualTestContext| {
            std::fs::write(&todo, contents).unwrap();
            let (session, stale) = app.read_with(cx, |app, cx| {
                let model = app.session.read(cx);
                let selected = model.selected().unwrap();
                let revision = model.revision().unwrap();
                let first = &selected.file.items[0];
                let stale = crate::todo_commands::target(selected, revision, first);
                (app.session.clone(), stale)
            });
            session.update(cx, |model, cx| {
                let complete = crate::command_queue::TodoCommand::Complete {
                    target: stale,
                    completed: true,
                };
                model.enqueue(Command::Todo(complete), cx)
            });
            cx.run_until_parked();
        };
        let shown = |cx: &mut VisualTestContext| {
            app.read_with(cx, |app, _| app.list_view.displayed_lines().len())
        };

        // A refresh while C (item 3) is dragged: the drop moves nothing.
        pick_up(row(3, cx), cx);
        let changed = "X\nA\n\nx 2026-01-01 Done\nB\nC\nD\n";
        refresh(changed, cx);
        assert_eq!(shown(cx), 5);
        drop(row(5, cx), cx);
        assert_eq!(disk(), changed);
        unselected(changed, cx);

        // A refresh between the mouse-down on B (item 3) and the drag's start, which then takes
        // its payload from a row now showing A: still nothing moves.
        let press = row(3, cx);
        cx.simulate_mouse_down(press, MouseButton::Left, Modifiers::none());
        let changed = "Z\nX\nA\n\nx 2026-01-01 Done\nB\nC\nD\n";
        refresh(changed, cx);
        assert_eq!(shown(cx), 6);
        let nudge = press + point(px(0.), px(-10.));
        cx.simulate_mouse_move(nudge, MouseButton::Left, Modifiers::none());
        drop(row(6, cx), cx);
        assert_eq!(disk(), changed);
        unselected(changed, cx);

        // Edit A, then press B, which ends the edit while B's row is not yet draggable, and drag
        // B onto C: the press picked nothing up, so nothing moves (not the edited A).
        double_click(row(2, cx), cx);
        assert!(app.read_with(cx, |app, _| app.list_view.editing.is_some()));
        let press = row(4, cx);
        cx.simulate_mouse_down(press, MouseButton::Left, Modifiers::none());
        cx.run_until_parked();
        let nudge = press + point(px(0.), px(-10.));
        cx.simulate_mouse_move(nudge, MouseButton::Left, Modifiers::none());
        drop(row(5, cx), cx);
        assert_eq!(disk(), changed);
        unselected(changed, cx);

        // Option-Up on B refused by a prepended line, whose refresh shifts every line.
        app.update_in(cx, |app, window, cx| {
            app.list_view.set_cursor(Some(3));
            window.focus(&app.list_view.list_focus, cx)
        });
        let changed = "W\nZ\nX\nA\n\nx 2026-01-01 Done\nB\nC\nD\n";
        std::fs::write(&todo, changed).unwrap();
        cx.simulate_keystrokes("alt-up");
        cx.run_until_parked();
        assert_eq!(disk(), changed);
        unselected(changed, cx);

        // Grouped by Due date, neither keys nor drags move rows.
        apply(FilterEdit::Grouped(true), cx);
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("down alt-down");
        cx.run_until_parked();
        drag(row(3, cx), row(0, cx), cx);
        assert_eq!(disk(), changed);

        // With deletion: delete Z, whose follow-up puts the cursor on X, then move X up. Each
        // is its own change, and Undo reverts only the move.
        apply(FilterEdit::Grouped(false), cx);
        app.update_in(cx, |app, window, cx| {
            app.list_view.set_cursor(Some(1));
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("delete");
        cx.run_until_parked();
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        cx.executor().advance_clock(*ANIMATION_DURATION);
        cx.run_until_parked();
        cx.executor()
            .advance_clock(std::time::Duration::from_secs(1));
        cx.run_until_parked();
        let deleted = "W\nX\nA\n\nx 2026-01-01 Done\nB\nC\nD\n";
        assert_eq!(disk(), deleted);
        assert_eq!(cursor(cx), (Some(1), Some(2)), "on X");
        cx.simulate_keystrokes("alt-up");
        cx.run_until_parked();
        assert_eq!(disk(), "X\nW\nA\n\nx 2026-01-01 Done\nB\nC\nD\n");
        assert_eq!(cursor(cx), (Some(0), Some(1)), "X moved with the cursor");
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(disk(), deleted, "Undo reverts the move only");
    }
}
