//! App shell: window frame, title bar (with the Active-workspace indicator), the content card, and the Workspace
//! sidebar's slot and slide. Mirrors `routes/+layout.svelte`; read-only.
//!
//! Feature areas render through their own modules:
//! - [`sidebar`]: Workspaces list and Overview (the completion-view selector).
//! - [`list_view`]: the main pane (query bar, List view, status bar).

mod list_view;
mod row_editor;
mod sidebar;

use std::time::Duration;

use gpui_kit::assets::IconName;
use gpui_kit::base::{transition, RoundedFrameCover, Transition};
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::dialog::ANIMATION_DURATION;
use gpui_kit::component::input;
use gpui_kit::component::notification::Notification;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::component::{Disableable, Icon, Sizable, TitleBar, WindowExt as _};
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use tuxedo_core::WorkspaceColor;

use crate::command_queue::OutcomeKind;
use crate::model::{SessionModel, SessionState};
use crate::theme::{self, hex, Palette};
use crate::todo_commands::local_today;
use crate::{saved_views_ui, workspace_switcher, workspace_ui};
use list_view::ListView;
use sidebar::WorkspaceSidebar;

const TOOLBAR_HEIGHT: f32 = 40.;
/// The sidebar's open/close slide (Electron's `duration-200 ease-linear`).
const SIDEBAR_TRANSITION: Duration = Duration::from_millis(200);
/// The content card's radius (`rounded-xl`).
const CARD_RADIUS: f32 = 14.;

actions!(
    tuxedo,
    [
        UndoTodo,
        FocusQuery,
        QuickAdd,
        Quit,
        ToggleSidebar,
        NewWorkspace,
        SaveView,
        ToggleDeferred,
        SwitchWorkspace,
        CompleteItem,
        EditItem,
        DeleteItem,
        MoveItemUp,
        MoveItemDown,
    ]
);

/// Cmd-1 to Cmd-9: shows the Workspace at this 1-based position in sidebar order.
#[derive(Clone, Debug, PartialEq, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct SelectWorkspace(pub usize);

/// A key context no element has: bindings in it never fire and only label menu items.
const MENU_ONLY: &str = "MenuOnly";

/// One Item-menu entry: a menu-only action that forwards to the List view's row action while
/// the Item menu applies, labeled with the row key that runs the row action directly.
struct ItemEntry {
    label: &'static str,
    menu: Box<dyn Action>,
    row: Box<dyn Action>,
    label_key: KeyBinding,
    /// Starts a new group: a separator goes before it.
    new_group: bool,
    /// Applies only while rows can move: Sort File, Group None.
    reorders: bool,
}

impl ItemEntry {
    fn new<M: Action + Clone>(
        label: &'static str,
        menu: M,
        row: impl Action,
        key: &'static str,
    ) -> Self {
        Self {
            label,
            menu: menu.boxed_clone(),
            row: row.boxed_clone(),
            label_key: KeyBinding::new(key, menu, Some(MENU_ONLY)),
            new_group: false,
            reorders: false,
        }
    }

    fn new_group(self) -> Self {
        Self {
            new_group: true,
            ..self
        }
    }

    fn reorders(self) -> Self {
        Self {
            reorders: true,
            ..self
        }
    }
}

/// The Item menu, in order; each entry is one line.
///
/// Its own actions (not the row actions) keep bare-letter keys out of text fields: macOS offers a
/// key the focused element did not handle to the menu bar, and a menu item is enabled only while
/// its action has a handler on the focus path. The row editor's field sits inside the list,
/// whose row-action handlers are always on that path; these handlers exist only while the Item
/// menu applies (see [`ListView::item_menu_applies`]).
fn item_menu() -> Vec<ItemEntry> {
    vec![
        ItemEntry::new("Complete/Reopen", CompleteItem, row_editor::ToggleRow, "x"),
        ItemEntry::new("Edit", EditItem, row_editor::EditRow, "e"),
        ItemEntry::new("Move Up", MoveItemUp, row_editor::MoveRowUp, "alt-up")
            .new_group()
            .reorders(),
        ItemEntry::new(
            "Move Down",
            MoveItemDown,
            row_editor::MoveRowDown,
            "alt-down",
        )
        .reorders(),
        ItemEntry::new("Delete…", DeleteItem, row_editor::DeleteRow, "backspace").new_group(),
    ]
}

/// App-wide key bindings. Undo last change and quick add stay out of text fields, so Cmd-Z
/// there undoes typing instead of the last Todo-file change.
pub fn bind_keys(cx: &mut App) {
    const APP: Option<&str> = Some("Tuxedo");
    cx.bind_keys([
        KeyBinding::new("cmd-z", UndoTodo, Some("Tuxedo && !Input")),
        KeyBinding::new("cmd-f", FocusQuery, None),
        KeyBinding::new("cmd-n", QuickAdd, Some("Tuxedo && !Input")),
        KeyBinding::new("cmd-q", Quit, None),
        KeyBinding::new("cmd-b", ToggleSidebar, APP),
        KeyBinding::new("cmd-shift-n", NewWorkspace, APP),
        KeyBinding::new("cmd-shift-s", SaveView, APP),
        KeyBinding::new("cmd-p", SwitchWorkspace, APP),
        KeyBinding::new("cmd-1", SelectWorkspace(1), APP),
        KeyBinding::new("cmd-2", SelectWorkspace(2), APP),
        KeyBinding::new("cmd-3", SelectWorkspace(3), APP),
        KeyBinding::new("cmd-4", SelectWorkspace(4), APP),
        KeyBinding::new("cmd-5", SelectWorkspace(5), APP),
        KeyBinding::new("cmd-6", SelectWorkspace(6), APP),
        KeyBinding::new("cmd-7", SelectWorkspace(7), APP),
        KeyBinding::new("cmd-8", SelectWorkspace(8), APP),
        KeyBinding::new("cmd-9", SelectWorkspace(9), APP),
    ]);
    row_editor::bind_keys(cx);
    cx.bind_keys(item_menu().into_iter().map(|entry| entry.label_key));
}

/// Installs the menu bar. Quit (Cmd-Q) lets admitted commands finish before the app quits.
pub fn install_menu(root: &Entity<TuxedoApp>, cx: &mut App) {
    let session = root.read(cx).session.clone();
    cx.on_action(move |_: &Quit, cx| session.update(cx, |model, cx| model.request_quit(cx)));
    let menus = root.read(cx).menu_state(cx);
    cx.set_menus(menus.menus());
    root.update(cx, |app, _| app.menu_state = Some(menus));
}

/// What the menu bar shows beyond fixed items: rebuilt only when this changes.
#[derive(Clone, Debug, PartialEq)]
struct MenuState {
    /// Show deferred's check mark, while a Workspace is shown.
    show_deferred: Option<bool>,
    /// The Go menu's first nine Workspaces, in sidebar order.
    workspaces: Vec<SharedString>,
}

impl MenuState {
    /// Every menu shows each action with its shortcut, which macOS also finds through the Help
    /// menu's search. A menu item is enabled while its action has a handler on the focus path
    /// (see `TuxedoApp::render`).
    fn menus(&self) -> Vec<Menu> {
        let item_actions = item_menu().into_iter().flat_map(|entry| {
            let separator = entry.new_group.then(MenuItem::separator);
            separator.into_iter().chain([MenuItem::Action {
                name: entry.label.into(),
                action: entry.menu,
                os_action: None,
                checked: false,
                disabled: false,
            }])
        });
        let workspaces = self
            .workspaces
            .iter()
            .enumerate()
            .map(|(index, name)| MenuItem::action(name.clone(), SelectWorkspace(index + 1)));
        vec![
            Menu::new("Tuxedo").items([MenuItem::action("Quit Tuxedo", Quit)]),
            Menu::new("File").items([
                MenuItem::action("New Workspace…", NewWorkspace),
                MenuItem::action("Quick Add", QuickAdd),
            ]),
            Menu::new("Edit").items([
                MenuItem::os_action("Undo", input::Undo, OsAction::Undo),
                MenuItem::os_action("Redo", input::Redo, OsAction::Redo),
                MenuItem::separator(),
                MenuItem::os_action("Cut", input::Cut, OsAction::Cut),
                MenuItem::os_action("Copy", input::Copy, OsAction::Copy),
                MenuItem::os_action("Paste", input::Paste, OsAction::Paste),
                MenuItem::os_action("Select All", input::SelectAll, OsAction::SelectAll),
                MenuItem::separator(),
                MenuItem::action("Find", FocusQuery),
            ]),
            Menu::new("View").items([
                MenuItem::action("Toggle Sidebar", ToggleSidebar),
                MenuItem::action("Show Deferred", ToggleDeferred)
                    .checked(self.show_deferred == Some(true)),
                MenuItem::separator(),
                MenuItem::action("Save View…", SaveView),
            ]),
            Menu::new("Item").items(item_actions),
            Menu::new("Go").items(
                [
                    MenuItem::action("Switch Workspace…", SwitchWorkspace),
                    MenuItem::separator(),
                ]
                .into_iter()
                .chain(workspaces),
            ),
            // macOS adds its menu search here.
            Menu::new("Help"),
        ]
    }
}

pub struct TuxedoApp {
    /// Focused at startup so app actions (such as Undo) dispatch with nothing else focused.
    focus_handle: FocusHandle,
    session: Entity<SessionModel>,
    sidebar_open: bool,
    sidebar: WorkspaceSidebar,
    list_view: ListView,
    /// What the installed menu bar shows; `None` until [`install_menu`].
    menu_state: Option<MenuState>,
    /// Counts focus losses, so a deferred focus check acts only for the latest one.
    focus_losses: u64,
    _subscriptions: Vec<Subscription>,
}

impl TuxedoApp {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let session = cx.new(SessionModel::new);
        Self::with_session(session, window, cx)
    }

    fn with_session(
        session: Entity<SessionModel>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let subscriptions = vec![
            cx.observe(&session, |this, _, cx| this.session_changed(cx)),
            cx.observe_in(&session, window, |_, session, window, cx| {
                present_outcomes(&session, window, cx)
            }),
            cx.observe_window_appearance(window, |_, window, cx| theme::init(window, cx)),
        ];
        let model = session.downgrade();
        // Closing waits for admitted commands; `present_outcomes` closes once they finish.
        window.on_window_should_close(cx, move |_, cx| {
            model
                .update(cx, |model, _| model.request_close())
                .unwrap_or(true)
        });
        let focus_handle = cx.focus_handle();
        window.focus(&focus_handle, cx);
        // When focus is stranded (see `focus_stranded`), the app root takes it, so app actions
        // keep working: at once when its element left the tree (a list or field replaced by an
        // empty state). A closing dialog clears focus on purpose and hands it back to where it
        // was opened from once its exit transition ends, possibly to an element gone meanwhile;
        // so after a cleared focus the check waits past that. Each focus loss supersedes the
        // previous wait, so one dialog's wait never acts during another's.
        let focus_lost = cx.on_focus_lost(window, |this: &mut Self, window, cx| {
            this.focus_losses += 1;
            let loss = this.focus_losses;
            if window.focused(cx).is_some() {
                if this.focus_stranded(window, cx) {
                    window.focus(&this.focus_handle, cx);
                }
                return;
            }
            cx.spawn_in(window, async move |this, cx| {
                cx.background_executor()
                    .timer(*ANIMATION_DURATION * 2)
                    .await;
                this.update_in(cx, |this, window, cx| {
                    if this.focus_losses == loss && this.focus_stranded(window, cx) {
                        window.focus(&this.focus_handle, cx);
                    }
                })
                .ok();
            })
            .detach();
        });
        let mut app = Self {
            focus_handle,
            session,
            sidebar_open: true,
            sidebar: WorkspaceSidebar,
            list_view: ListView::new(window, cx),
            menu_state: None,
            focus_losses: 0,
            _subscriptions: subscriptions.into_iter().chain([focus_lost]).collect(),
        };
        app.session_changed(cx);
        app
    }

    /// Whether nothing usable has focus: nothing is focused, or the focused element is not in
    /// this frame, while no dialog is open (it holds focus itself). The row editor's input is
    /// the exception: the virtualized list unmounts a row scrolled out of view, and the retained
    /// editor takes focus back when it scrolls in again.
    fn focus_stranded(&self, window: &mut Window, cx: &mut App) -> bool {
        if window.has_active_dialog(cx) {
            return false;
        }
        let Some(focused) = window.focused(cx) else {
            return true;
        };
        let editor_holds_focus = self
            .list_view
            .editing
            .as_ref()
            .is_some_and(|edit| edit.field.input.read(cx).focus_handle(cx) == focused);
        !focused.is_rendered(window) && !editor_holds_focus
    }

    /// Runs whenever the session model notifies: accepted data, command outcomes, pending
    /// switches. Recomputes the List view's projection, which clears the query on a
    /// Workspace change, and shows a rewritten query in its field.
    fn session_changed(&mut self, cx: &mut Context<Self>) {
        let selected = self.session.read(cx).selected();
        self.list_view.reproject(selected, local_today());
        self.list_view.sync_query_field(cx);
        self.list_view.follow_replies(&self.session, cx);
        if self.menu_state.is_some() {
            let menus = self.menu_state(cx);
            if self.menu_state.as_ref() != Some(&menus) {
                cx.set_menus(menus.menus());
                self.menu_state = Some(menus);
            }
        }
        cx.notify();
    }

    fn menu_state(&self, cx: &App) -> MenuState {
        let model = self.session.read(cx);
        MenuState {
            show_deferred: model
                .selected()
                .map(|s| s.workspace.show_deferred.unwrap_or(false)),
            workspaces: model
                .workspaces()
                .iter()
                .take(9)
                .map(|w| w.name.clone().into())
                .collect(),
        }
    }

    /// Cmd-B and the title bar's toggle: opens or closes the sidebar with its slide.
    fn toggle_sidebar(&mut self, cx: &mut Context<Self>) {
        // macOS posts no change notification; re-read the setting here.
        gpui_kit::base::apply_system_reduce_motion(cx);
        self.set_sidebar_open(!self.sidebar_open, cx);
    }

    /// Cmd-1 to Cmd-9: switches to the Workspace at that sidebar position, like a click there.
    fn select_workspace(&mut self, position: usize, cx: &mut Context<Self>) {
        let id = position
            .checked_sub(1)
            .and_then(|index| self.session.read(cx).workspaces().get(index))
            .map(|w| w.id.clone());
        if let Some(id) = id {
            self.session.update(cx, |model, cx| model.select(&id, cx));
        }
    }

    /// The handlers of menu actions that apply now. A menu item is enabled while its action has
    /// a handler on the focus path, so registering a handler only while its action applies is
    /// what disables the item (and keeps its key equivalent from taking a key).
    fn menu_handlers(&self, root: Div, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let in_field = window.has_focused_input(cx);
        let model = self.session.read(cx);
        let restored = !matches!(model.state(), SessionState::Restoring);
        let selected = model.selected();
        let projection = self.list_view.projection(selected);
        let shows_workspace = selected.is_some();
        let deferred = selected
            .zip(projection)
            .filter(|(_, projection)| saved_views_ui::show_deferred_applies(projection))
            .map(|(s, _)| {
                let shown = s.workspace.show_deferred.unwrap_or(false);
                (s.workspace.id.clone(), shown)
            });
        let saveable = selected.zip(projection).is_some_and(|(_, projection)| {
            saved_views_ui::save_unavailable(&self.session, projection, cx).is_none()
        });
        let can_switch = restored && !model.workspaces().is_empty();
        let item_menu_applies = self.list_view.item_menu_applies(window);
        let reorderable = selected.is_some_and(|s| self.list_view.file_order(s));
        // A valid catalogue, possibly empty; not while restoring or when it is unavailable.
        let ready = matches!(model.state(), SessionState::Ready(_));
        // Quick add stays out of text fields, from the keyboard and from the menu.
        let quick_add = shows_workspace && !in_field;
        // The Edit menu's Undo is the field's own while a field has focus (in a dialog too, whose
        // field handles it); elsewhere it is Undo last change, while there is one.
        let undo_todo = !in_field && model.undo_label().is_some();
        // Find only while the query field is rendered.
        let find = projection.is_some();
        root.when(undo_todo, |root| {
            root.on_action(cx.listener(|this, _: &input::Undo, _, cx| {
                this.session.update(cx, |model, cx| model.undo(cx));
            }))
        })
        .when(find, |root| {
            root.on_action(cx.listener(|this, _: &FocusQuery, window, cx| {
                this.focus_query(window, cx);
            }))
        })
        .when(quick_add, |root| {
            root.on_action(cx.listener(|this, _: &QuickAdd, window, cx| {
                if !window.has_active_dialog(cx) {
                    this.list_view.focus_quick_add(window, cx);
                }
            }))
        })
        .when(shows_workspace, |root| {
            root.on_action(cx.listener(|this, _: &ToggleSidebar, _, cx| this.toggle_sidebar(cx)))
        })
        .when(ready, |root| {
            root.on_action(cx.listener(|this, _: &NewWorkspace, window, cx| {
                workspace_ui::open_create(this.session.clone(), window, cx)
            }))
        })
        .when(saveable, |root| {
            root.on_action(cx.listener(|this, _: &SaveView, window, cx| {
                let model = this.session.read(cx);
                let Some(selected) = model.selected() else {
                    return;
                };
                let id = selected.workspace.id.clone();
                let query = this.list_view.projection.query().to_owned();
                saved_views_ui::open_save(this.session.clone(), id, query, window, cx);
            }))
        })
        .when_some(deferred, |root, (id, shown)| {
            root.on_action(cx.listener(move |this, _: &ToggleDeferred, _, cx| {
                saved_views_ui::toggle_show_deferred(&this.session, &id, shown, cx)
            }))
        })
        .when(can_switch, |root| {
            root.on_action(cx.listener(|this, _: &SwitchWorkspace, window, cx| {
                workspace_switcher::open(this.session.clone(), window, cx)
            }))
            .on_action(cx.listener(|this, action: &SelectWorkspace, _, cx| {
                this.select_workspace(action.0, cx)
            }))
        })
        .when(item_menu_applies, |root| {
            let entries = item_menu().into_iter();
            let entries = entries.filter(|entry| reorderable || !entry.reorders);
            entries.fold(root, |root, entry| {
                let row = entry.row;
                // The list has focus, so the row action reaches its handler there.
                root.on_boxed_action(&*entry.menu, move |_, window, cx| {
                    window.dispatch_action(row.boxed_clone(), cx)
                })
            })
        })
    }

    /// Cmd-F, and screenshot mode's `TUXEDO_FOCUS=query`.
    pub fn focus_query(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.list_view.focus_query(window, cx);
    }

    /// Screenshot mode's `TUXEDO_QUICK_ADD`.
    #[cfg(feature = "screenshot")]
    pub fn quick_add_for_screenshot(
        &mut self,
        text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        ListView::type_quick_add(self, text, window, cx);
    }

    /// Screenshot mode's `TUXEDO_KEYS`: the list takes focus first.
    #[cfg(feature = "screenshot")]
    pub fn focus_list(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.focus(&self.list_view.list_focus, cx);
        cx.notify();
    }

    /// Screenshot mode's `TUXEDO_EDIT_ROW`.
    #[cfg(feature = "screenshot")]
    pub fn edit_row_for_screenshot(
        &mut self,
        spec: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        ListView::edit_for_screenshot(self, spec, window, cx);
    }

    /// Screenshot mode's `TUXEDO_DATE`.
    #[cfg(feature = "screenshot")]
    pub fn date_for_screenshot(
        &mut self,
        target: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        ListView::date_for_screenshot(self, target, window, cx);
    }

    /// Workspace command UI layered over the window: create/edit/delete dialogs (#258).
    fn render_workspace_ui(&self, _p: &Palette, _cx: &Context<Self>) -> Option<AnyElement> {
        None
    }

    #[cfg(feature = "screenshot")]
    pub fn session(&self) -> &Entity<SessionModel> {
        &self.session
    }

    #[cfg(feature = "screenshot")]
    pub fn sidebar_open(&self) -> bool {
        self.sidebar_open
    }

    pub fn set_sidebar_open(&mut self, open: bool, cx: &mut Context<Self>) {
        self.sidebar_open = open;
        cx.notify();
    }
}

impl Render for TuxedoApp {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = Palette::current(cx);
        // One stable id for both directions, so a quick re-toggle reverses from the current width.
        // Snaps under reduced motion and stops requesting frames at rest.
        let sidebar_width = transition(
            ("workspace-sidebar", "width"),
            if self.sidebar_open {
                sidebar::WIDTH
            } else {
                0.
            },
            Transition::new(SIDEBAR_TRANSITION).ease(|t| t),
            window,
            cx,
        );
        let root = self.menu_handlers(v_flex(), window, cx);
        let model = self.session.read(cx);
        let restored = !matches!(model.state(), SessionState::Restoring);
        // Mounted even when closed, so its scroll state survives a close and reopen. At width 0
        // the slot's clip leaves it nothing to paint or hit-test.
        let shows_sidebar = restored;

        root.size_full()
            // Key bindings need a context to match; `!Input` keeps Undo last change out of fields.
            .key_context("Tuxedo")
            .track_focus(&self.focus_handle)
            // Before any target: a click outside the row being edited ends that edit.
            .capture_any_mouse_down(cx.listener(|this, event: &MouseDownEvent, _, cx| {
                this.list_view.outside_click(event.position, cx)
            }))
            // Cmd-Z outside text fields (its binding keeps it out of them).
            .on_action(cx.listener(|this, _: &UndoTodo, _, cx| {
                this.session.update(cx, |model, cx| model.undo(cx));
            }))
            .bg(hex(p.window_background))
            .text_color(hex(p.foreground))
            .font_family(theme::UI_FONT)
            .child(self.render_title_bar(indicator(model), model.undo_label(), p, cx))
            .child(
                // A plain row (not `h_flex`, which centers) so the inset card spans the height.
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .min_w_0()
                    .overflow_hidden()
                    .child(
                        // A block frame (no `flex`): `RoundedFrameCover` sits after the content
                        // and positions itself by moving up one frame height.
                        div()
                            .relative()
                            .flex_1()
                            .min_h_0()
                            .min_w_0()
                            .m_1()
                            .overflow_hidden()
                            .rounded(px(CARD_RADIUS))
                            .border_1()
                            .border_color(hex(p.border))
                            .bg(hex(p.background))
                            .shadow_sm()
                            .child(
                                div()
                                    .size_full()
                                    .flex()
                                    .when(shows_sidebar, |content| {
                                        content.child(self.render_sidebar_slot(
                                            sidebar_width,
                                            p,
                                            cx,
                                        ))
                                    })
                                    .child(self.list_view.render(&self.session, window, p, cx)),
                            )
                            // GPUI clips children to a rectangle; this paints the window
                            // background into the corner notches so nothing pokes past the
                            // rounded border, including scrolled or hovered rows.
                            .child(
                                RoundedFrameCover::uniform(px(CARD_RADIUS))
                                    .frame_border(px(1.))
                                    .backdrop(hex(p.window_background)),
                            ),
                    ),
            )
            .children(self.render_workspace_ui(p, cx))
    }
}

impl TuxedoApp {
    fn render_title_bar(
        &self,
        indicator: Option<Indicator>,
        undo_label: Option<&str>,
        p: &Palette,
        cx: &Context<Self>,
    ) -> impl IntoElement {
        let undo_tooltip = format!("{} (⌘Z)", undo_label.unwrap_or("Undo last change"));
        let shows_workspace = indicator.is_some();
        TitleBar::new()
            .h(px(TOOLBAR_HEIGHT))
            .bg(hex(p.window_background))
            .border_0()
            .text_sm()
            .text_color(hex(p.muted_foreground))
            .child(
                h_flex()
                    .pl_4()
                    .gap_1()
                    .when(shows_workspace, |bar| {
                        bar.child(
                            Button::new("toggle-sidebar")
                                .ghost()
                                .small()
                                .icon(Icon::new(IconName::PanelLeft))
                                .tooltip("Toggle sidebar")
                                .on_click(cx.listener(|this, _, _, cx| this.toggle_sidebar(cx))),
                        )
                        .child(
                            Button::new("undo")
                                .ghost()
                                .small()
                                .icon(Icon::new(IconName::Undo2))
                                .tooltip(undo_tooltip)
                                .disabled(undo_label.is_none())
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.session.update(cx, |model, cx| model.undo(cx));
                                })),
                        )
                    })
                    .when_some(indicator, |bar, indicator| {
                        bar.child(render_indicator(indicator, p, cx))
                    })
                    .when(!shows_workspace, |bar| {
                        bar.child(
                            div()
                                .pl_2()
                                .text_xs()
                                .font_weight(FontWeight::SEMIBOLD)
                                .child("Tuxedo"),
                        )
                    }),
            )
    }

    /// The sidebar's layout slot animates `width` while the sidebar keeps its full width,
    /// pinned to the slot's right edge, so it slides out to the left under the clip instead of
    /// being squeezed. While closing or closed an occluding overlay makes it inert, like
    /// Electron's `inert`: no clicks, hover, or scrolling.
    fn render_sidebar_slot(&self, width: f32, p: &Palette, cx: &Context<Self>) -> impl IntoElement {
        div()
            .id("workspace-sidebar-slot")
            .when(cfg!(test), |slot| {
                slot.debug_selector(|| "workspace-sidebar-slot".into())
            })
            .relative()
            .flex()
            .justify_end()
            .h_full()
            .w(px(width))
            .min_w_0()
            .flex_shrink_0()
            .overflow_hidden()
            .child(self.sidebar.render(
                &self.session,
                self.list_view.projection(self.session.read(cx).selected()),
                p,
                cx,
            ))
            .when(!self.sidebar_open, |slot| {
                slot.child(div().absolute().inset_0().occlude())
            })
    }
}

/// Shows each command outcome the model has not presented yet as a notification, and closes the
/// window once a requested close has waited for the queue to drain.
fn present_outcomes(session: &Entity<SessionModel>, window: &mut Window, cx: &mut App) {
    let (outcomes, close) =
        session.update(cx, |model, _| (model.take_outcomes(), model.close_ready()));
    for outcome in outcomes {
        let message = outcome.message.clone().unwrap_or_default();
        let note = match outcome.kind {
            // The changed row is the outcome; a notice adds to it.
            OutcomeKind::Applied if outcome.message.is_none() => continue,
            OutcomeKind::Applied => Notification::info(message),
            OutcomeKind::Conflict | OutcomeKind::Failed => {
                Notification::error(message).title(outcome.title)
            }
        };
        window.push_notification(note, cx);
    }
    if close {
        window.remove_window();
    }
}

/// The title bar's Active-workspace indicator: its Workspace color and name, or the Workspace
/// being opened while a switch is pending.
struct Indicator {
    color: WorkspaceColor,
    name: SharedString,
    opening: Option<SharedString>,
}

/// Opens the Workspace switcher, like Cmd-P.
fn render_indicator(
    indicator: Indicator,
    p: &Palette,
    cx: &Context<TuxedoApp>,
) -> impl IntoElement {
    let (dot, _) = p.workspace(indicator.color);
    let label = indicator.opening.unwrap_or(indicator.name);
    Button::new("workspace-indicator")
        .ghost()
        .small()
        .ml_1()
        .tooltip("Switch workspace (⌘P)")
        .child(
            h_flex()
                .gap_2()
                .max_w(px(280.))
                .text_sm()
                .font_weight(FontWeight::MEDIUM)
                .text_color(hex(p.foreground))
                .child(div().size_2().flex_shrink_0().rounded_full().bg(dot))
                .child(div().min_w_0().truncate().child(label))
                .child(
                    Icon::new(IconName::ChevronsUpDown)
                        .size_3()
                        .text_color(hex(p.muted_foreground)),
                ),
        )
        .on_click(cx.listener(|this, _, window, cx| {
            workspace_switcher::open(this.session.clone(), window, cx)
        }))
}

fn indicator(model: &SessionModel) -> Option<Indicator> {
    let workspace = &model.selected()?.workspace;
    let opening = model.pending().map(|id| {
        let name = model.workspaces().iter().find(|w| w.id == id);
        format!("Opening {}…", name.map_or("Workspace", |w| w.name.as_str())).into()
    });
    Some(Indicator {
        color: workspace.color,
        name: workspace.name.clone().into(),
        opening,
    })
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    // Explicit imports: a glob of gpui would shadow the built-in `#[test]` the macro expands to.
    use gpui_kit::{point, px, AppContext as _, Modifiers, TestAppContext};

    use std::cell::Cell;
    use std::rc::Rc;

    use gpui_kit::component::input::InputEvent;
    use tuxedo_core::CompletionView;

    use super::list_view::ListView;
    use super::{TuxedoApp, SIDEBAR_TRANSITION};
    use crate::model::tests::{catalogue, A, C};
    use crate::model::SessionModel;
    use crate::query_ui::FilterEdit;
    use gpui_kit::component::WindowExt as _;

    #[gpui_kit::test]
    fn the_autocomplete_popover_takes_keys_only_while_open(cx: &mut TestAppContext) {
        cx.update(gpui_kit::init);
        cx.update(super::bind_keys);
        let path = catalogue("query-autocomplete");
        std::fs::write(
            path.with_file_name("A.txt"),
            "Plan +Work +Web @home\nOther\n",
        )
        .unwrap();
        let session = cx.new(|cx| SessionModel::restore_from(Some(path), cx));
        let (app, cx) = rooted(session.clone(), cx);
        cx.run_until_parked();
        let query = |cx: &mut gpui_kit::VisualTestContext| {
            app.read_with(cx, |app, cx| app.list_view.query_text(cx))
        };

        // Cmd-F focuses the field; `+W` offers +Web then +Work, opening on the first; Down
        // highlights +Work, Up and Down wrap, and Enter takes the highlighted row.
        let highlighted = |cx: &mut gpui_kit::VisualTestContext| {
            app.update_in(cx, |app, window, cx| {
                app.list_view.highlighted_row(window, cx)
            })
        };
        cx.simulate_keystrokes("cmd-f");
        cx.simulate_input("pl +W");
        assert_eq!(highlighted(cx), Some(0));
        cx.simulate_keystrokes("up");
        assert_eq!(highlighted(cx), Some(1));
        cx.simulate_keystrokes("down");
        assert_eq!(highlighted(cx), Some(0));
        cx.simulate_keystrokes("down");
        assert_eq!(highlighted(cx), Some(1));
        cx.simulate_keystrokes("enter");
        cx.run_until_parked();
        assert_eq!(query(cx), "pl +Work ");

        // Closed (the caret follows a space): Enter reaches the field, which reports it, and
        // the text stays. Every popover key shares that pass-through; a single-line field
        // gives Up and Down no visible effect to observe.
        let state = app.read_with(cx, |app, _| app.list_view.query_state().clone());
        let presses = Rc::new(Cell::new(0));
        let _presses = cx.update(|_, cx| {
            let presses = presses.clone();
            cx.subscribe(&state, move |_, event: &InputEvent, _| {
                if let InputEvent::PressEnter { .. } = event {
                    presses.set(presses.get() + 1);
                }
            })
        });
        cx.simulate_keystrokes("enter down");
        cx.run_until_parked();
        assert_eq!((query(cx).as_str(), presses.get()), ("pl +Work ", 1));

        // Escape closes the popover, so Enter does not accept; typing reopens it for Tab.
        // Meanwhile the unfinished `@h` matches as a prefix instead of emptying the list.
        cx.simulate_input("@h");
        cx.run_until_parked();
        let shown = |cx: &mut gpui_kit::VisualTestContext| {
            app.read_with(cx, |app, cx| {
                let selected = app.session.read(cx).selected();
                app.list_view.projection(selected).unwrap().shown()
            })
        };
        assert_eq!(shown(cx), 1);
        cx.simulate_keystrokes("escape enter");
        cx.run_until_parked();
        assert_eq!(query(cx), "pl +Work @h");
        cx.simulate_input("o");
        cx.simulate_keystrokes("tab");
        cx.run_until_parked();
        assert_eq!(query(cx), "pl +Work @home ");
        // Accepting is one step of the field's own undo history.
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(query(cx), "pl +Work @ho");
        cx.simulate_keystrokes("cmd-shift-z");
        cx.run_until_parked();
        assert_eq!(query(cx), "pl +Work @home ");
        // Outside the field, Cmd-Z is Undo last change again.
        app.update_in(cx, |app, window, cx| window.focus(&app.focus_handle, cx));
        cx.run_until_parked();
        let undo_todo = app.update_in(cx, |app, window, _| {
            window
                .bindings_for_action_in(&super::UndoTodo, &app.focus_handle)
                .len()
        });
        assert_eq!(undo_todo, 1);
        let filters = |cx: &mut gpui_kit::VisualTestContext| {
            app.read_with(cx, |app, cx| {
                let selected = app.session.read(cx).selected();
                app.list_view
                    .projection(selected)
                    .unwrap()
                    .filters()
                    .clone()
            })
        };
        let applied = filters(cx);
        assert_eq!(
            (applied.projects.as_slice(), applied.contexts.as_slice()),
            (
                ["Work".to_owned()].as_slice(),
                ["home".to_owned()].as_slice()
            )
        );

        // Accepting `is:completed` for a word rewrites like Overview: `pri:` and `due:` go.
        app.update_in(cx, |app, window, cx| {
            ListView::apply_for_test(app, FilterEdit::Clear, window, cx);
            app.focus_query(window, cx);
        });
        cx.simulate_input("pri:A due:today is:open");
        cx.simulate_keystrokes("left left left left down down enter");
        cx.run_until_parked();
        assert_eq!(query(cx), "is:completed ");
        let applied = filters(cx);
        assert_eq!(
            Ok(applied.clone()),
            tuxedo_core::TodoFilters::parse(&query(cx))
        );
        assert_eq!(
            applied.completion,
            CompletionView::Completed,
            "Overview shows Completed"
        );

        // An Overview click is one step of the field's undo history too.
        app.update_in(cx, |app, window, cx| {
            ListView::apply_for_test(
                app,
                FilterEdit::Completion(CompletionView::Open),
                window,
                cx,
            )
        });
        cx.run_until_parked();
        assert_eq!(query(cx), "is:open ");
        assert_eq!(filters(cx).completion, CompletionView::Open);
        cx.simulate_keystrokes("cmd-z");
        cx.run_until_parked();
        assert_eq!(query(cx), "is:completed ");
        assert_eq!(filters(cx).completion, CompletionView::Completed);
    }

    #[gpui_kit::test]
    fn the_sidebar_ignores_clicks_while_it_slides_closed(cx: &mut TestAppContext) {
        cx.update(gpui_kit::init);
        let path = catalogue("inert-sidebar");
        let session = cx.new(|cx| SessionModel::restore_from(Some(path), cx));
        let (app, cx) = rooted(session.clone(), cx);
        cx.run_until_parked();
        let selected = |cx: &mut gpui_kit::VisualTestContext| {
            session.read_with(cx, |m, _| m.selected().map(|s| s.workspace.id.clone()))
        };
        assert_eq!(selected(cx).as_deref(), Some(A));

        // The toggle's frame starts the transition; later frames sample it at the advanced clock.
        app.update(cx, |app, cx| app.set_sidebar_open(false, cx));
        cx.run_until_parked();
        cx.executor().advance_clock(SIDEBAR_TRANSITION / 4);
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        let slot = cx
            .debug_bounds("workspace-sidebar-slot")
            .expect("slot is rendered");
        assert_eq!(slot.size.width, px(192.), "a linear quarter of 256px");

        // A quarter into the slide the row still shows, pinned to the shrinking slot's right edge.
        let row = cx
            .debug_bounds("workspace-row-2")
            .expect("row C is rendered");
        let visible = point(row.right() - px(8.), row.center().y);
        assert!(visible.x > px(0.), "row C is still on screen");
        cx.simulate_click(visible, Modifiers::none());
        cx.run_until_parked();
        assert_eq!(selected(cx).as_deref(), Some(A));

        // Closed, it stays mounted but entirely outside the zero-width slot's clip.
        cx.executor().advance_clock(SIDEBAR_TRANSITION);
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        let slot = cx
            .debug_bounds("workspace-sidebar-slot")
            .expect("closed sidebar stays mounted");
        assert_eq!(slot.size.width, px(0.));
        let row = cx
            .debug_bounds("workspace-row-2")
            .expect("row C stays mounted");
        assert!(row.right() <= slot.left(), "row C lies outside the clip");

        // Reopened, the same row responds again.
        app.update(cx, |app, cx| app.set_sidebar_open(true, cx));
        cx.run_until_parked();
        cx.executor()
            .advance_clock(SIDEBAR_TRANSITION + Duration::from_millis(50));
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        let row = cx
            .debug_bounds("workspace-row-2")
            .expect("row C is rendered");
        cx.simulate_click(row.center(), Modifiers::none());
        cx.run_until_parked();
        assert_eq!(selected(cx).as_deref(), Some(C));
    }

    /// The action of the Edit menu's Undo item, as the menu bar holds it.
    fn edit_menu_undo() -> Box<dyn gpui_kit::Action> {
        let menus = super::MenuState {
            show_deferred: None,
            workspaces: Vec::new(),
        }
        .menus();
        let edit = menus.iter().find(|menu| menu.name == "Edit").unwrap();
        edit.items
            .iter()
            .find_map(|item| match item {
                gpui_kit::MenuItem::Action { name, action, .. } if name == "Undo" => {
                    Some(action.boxed_clone())
                }
                _ => None,
            })
            .unwrap()
    }

    /// The app over `session`, in a window whose root hosts dialogs.
    fn rooted(
        session: gpui_kit::Entity<SessionModel>,
        cx: &mut TestAppContext,
    ) -> (
        gpui_kit::Entity<TuxedoApp>,
        &mut gpui_kit::VisualTestContext,
    ) {
        let mut app = None;
        let (_, cx) = cx.add_window_view(|window, cx| {
            crate::theme::init(window, cx);
            let view = cx.new(|cx| TuxedoApp::with_session(session, window, cx));
            app = Some(view.clone());
            gpui_kit::base::Root::new(view, window, cx)
        });
        (app.unwrap(), cx)
    }

    /// The app in a window whose root hosts dialogs, showing Workspace A with `contents`.
    fn rooted_app<'a>(
        name: &str,
        contents: &str,
        cx: &'a mut TestAppContext,
    ) -> (
        gpui_kit::Entity<TuxedoApp>,
        std::path::PathBuf,
        &'a mut gpui_kit::VisualTestContext,
    ) {
        cx.update(gpui_kit::init);
        cx.update(super::bind_keys);
        let path = catalogue(name);
        let todo = path.with_file_name("A.txt");
        std::fs::write(&todo, contents).unwrap();
        let session = cx.new(|cx| SessionModel::restore_from(Some(path), cx));
        let (app, cx) = rooted(session, cx);
        cx.run_until_parked();
        (app, todo, cx)
    }

    #[gpui_kit::test]
    fn the_item_menu_applies_only_to_the_focused_list_outside_a_row_edit(cx: &mut TestAppContext) {
        let (app, todo, cx) = rooted_app("item-menu", "One\nTwo\n", cx);
        // The menu bar enables an item while its action is available on the focus path; a
        // disabled item's key equivalent takes no key.
        // Complete/Reopen, Edit, Move Up, Move Down, Delete…
        let applies = |cx: &mut gpui_kit::VisualTestContext| {
            cx.update(|window, cx| {
                [
                    &super::CompleteItem as &dyn gpui_kit::Action,
                    &super::EditItem,
                    &super::MoveItemUp,
                    &super::MoveItemDown,
                    &super::DeleteItem,
                ]
                .map(|action| window.is_action_available(action, cx))
            })
        };
        const NONE: [bool; 5] = [false; 5];
        assert_eq!(applies(cx), NONE, "nothing has focus");
        let available = |action: &dyn gpui_kit::Action, cx: &mut gpui_kit::VisualTestContext| {
            cx.update(|window, cx| window.is_action_available(action, cx))
        };
        // Edit > Undo outside fields is Undo last change, enabled only once there is one.
        let undo = edit_menu_undo();
        assert!(!available(&*undo, cx), "nothing to undo yet");

        // On the focused list with the cursor on a row, every entry applies, and the menu's
        // actions run the row actions.
        let focus_list = |cx: &mut gpui_kit::VisualTestContext| {
            app.update_in(cx, |app, window, cx| {
                window.focus(&app.list_view.list_focus, cx)
            });
            cx.run_until_parked();
        };
        focus_list(cx);
        assert_eq!(applies(cx), NONE, "no row under the cursor");
        cx.simulate_keystrokes("down");
        assert_eq!(applies(cx), [true; 5]);
        cx.dispatch_action(super::MoveItemDown);
        cx.run_until_parked();
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "Two\nOne\n");
        cx.dispatch_action(super::MoveItemUp);
        cx.run_until_parked();
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One\nTwo\n");
        // Delete… asks first.
        cx.dispatch_action(super::DeleteItem);
        cx.run_until_parked();
        assert!(cx.update(|window, cx| window.has_active_dialog(cx)));
        cx.simulate_keystrokes("escape");
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One\nTwo\n");

        // Grouped, rows cannot move: Move Up and Move Down are disabled.
        let group = |grouped: bool, cx: &mut gpui_kit::VisualTestContext| {
            app.update_in(cx, |app, window, cx| {
                ListView::apply_for_test(app, FilterEdit::Grouped(grouped), window, cx)
            });
            focus_list(cx);
        };
        group(true, cx);
        assert_eq!(applies(cx), [true, true, false, false, true]);
        group(false, cx);
        assert_eq!(applies(cx), [true; 5]);
        cx.dispatch_action(super::CompleteItem);
        cx.run_until_parked();
        let first = std::fs::read_to_string(&todo).unwrap();
        assert!(first.starts_with("x "), "{first:?}");
        assert!(available(&*undo, cx));
        cx.update(|window, cx| window.dispatch_action(undo.boxed_clone(), cx));
        cx.run_until_parked();
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One\nTwo\n");

        // While a row is edited (its field sits inside the list), none applies, so bare letters
        // and Backspace reach the field.
        cx.dispatch_action(super::EditItem);
        cx.run_until_parked();
        assert!(app.read_with(cx, |app, _| app.list_view.editing.is_some()));
        assert_eq!(applies(cx), NONE, "a row is being edited");
        cx.simulate_input("xe");
        cx.simulate_keystrokes("backspace");
        let edited = app.read_with(cx, |app, cx| {
            let edit = app.list_view.editing.as_ref().unwrap();
            edit.field.input.read(cx).value().to_string()
        });
        assert!(edited.ends_with("Onex"), "{edited:?}");
        assert!(!cx.update(|window, cx| window.has_active_dialog(cx)));
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One\nTwo\n");

        // Quick add and the query field take them too.
        cx.simulate_keystrokes("escape cmd-n");
        assert_eq!(applies(cx), NONE, "quick add has focus");
        cx.simulate_keystrokes("cmd-f");
        assert_eq!(applies(cx), NONE, "the query has focus");

        // Save view needs a complete Query, as the core does: `due:t` still being typed filters
        // as a prefix but cannot be saved.
        cx.simulate_input("due:t");
        assert!(!available(&super::SaveView, cx), "an unfinished Query");
        cx.simulate_input("oday");
        assert!(available(&super::SaveView, cx));
    }

    #[gpui_kit::test]
    fn the_switcher_filters_and_switches_and_cmd_digits_follow_sidebar_order(
        cx: &mut TestAppContext,
    ) {
        let (app, todo, cx) = rooted_app("switcher", "One\n", cx);
        std::fs::write(todo.with_file_name("C.txt"), "").unwrap();
        let session = app.read_with(cx, |app, _| app.session.clone());
        let selected = |cx: &mut gpui_kit::VisualTestContext| {
            session.read_with(cx, |m, _| m.selected().map(|s| s.workspace.name.clone()))
        };
        let dialog = |cx: &mut gpui_kit::VisualTestContext| {
            cx.update(|window, cx| window.has_active_dialog(cx))
        };
        let list_focused = |cx: &mut gpui_kit::VisualTestContext| {
            app.update_in(cx, |app, window, _| {
                app.list_view.list_focus.is_focused(window)
            })
        };
        // Presses a key without running the background work it starts.
        let press = |key: &'static str, cx: &mut gpui_kit::VisualTestContext| {
            let key = gpui_kit::Keystroke::parse(key).unwrap();
            cx.update(|window, cx| window.dispatch_keystroke(key, cx));
        };

        // A row save whose reply arrives while the switcher is open leaves focus in the
        // switcher: X there is typed, and completes nothing behind it.
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("down e");
        cx.simulate_input(" more");
        press("enter", cx);
        press("cmd-p", cx);
        cx.run_until_parked();
        assert!(app.read_with(cx, |app, _| app.list_view.editing.is_none()));
        assert!(dialog(cx));
        assert!(!list_focused(cx));
        cx.simulate_input("x");
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One more\n");
        // Edit > Undo there undoes the search field's typing, not the saved row edit.
        let search = |cx: &mut gpui_kit::VisualTestContext| {
            cx.update(|window, cx| {
                let input = window.focused_input(cx)?.as_input()?.clone();
                Some(input.read(cx).value().to_string())
            })
        };
        assert_eq!(search(cx).as_deref(), Some("x"));
        let undo = edit_menu_undo();
        assert!(cx.update(|window, cx| window.is_action_available(&*undo, cx)));
        cx.update(|window, cx| window.dispatch_action(undo, cx));
        cx.run_until_parked();
        assert_eq!(search(cx).as_deref(), Some(""));
        assert_eq!(std::fs::read_to_string(&todo).unwrap(), "One more\n");
        cx.simulate_keystrokes("escape");
        assert!(!dialog(cx));

        // Cmd-3 shows the third Workspace in sidebar order. Its Todo file is empty, so the
        // focused list goes away; app shortcuts such as Cmd-P keep working.
        app.update_in(cx, |app, window, cx| {
            window.focus(&app.list_view.list_focus, cx)
        });
        cx.simulate_keystrokes("cmd-3");
        assert_eq!(selected(cx).as_deref(), Some("C"));
        cx.simulate_keystrokes("cmd-p");
        assert!(dialog(cx));

        // Escape closes the switcher with a query typed, and switches nothing.
        cx.simulate_input("b");
        cx.simulate_keystrokes("escape");
        assert!(!dialog(cx));
        assert_eq!(selected(cx).as_deref(), Some("C"));

        // Typing filters to the matching Workspace; Enter switches to it and closes.
        cx.simulate_keystrokes("cmd-p");
        cx.simulate_input("b");
        cx.simulate_keystrokes("enter");
        assert!(!dialog(cx));
        assert_eq!(selected(cx).as_deref(), Some("B"));
    }
}
