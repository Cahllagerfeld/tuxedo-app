//! The actions, the keyboard map and the menu bar, in one place.

use std::path::PathBuf;

use gpui_kit::component::input;
use gpui_kit::*;

use crate::recent::RecentFiles;
use crate::views::View;

actions!(
    tuxedo,
    [
        Open,
        ClearRecent,
        About,
        Quit,
        UndoChange,
        QuickAdd,
        FocusQuery,
        SelectPrevious,
        SelectNext,
        EditItem,
        ToggleComplete,
        DeleteItem,
        ToggleCompletedSection,
        ClearSearch,
        Cancel,
        CopyDraft,
    ]
);

/// Shows one of the sidebar's views.
#[derive(Clone, PartialEq, Debug, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct SelectView {
    pub view: View,
}

/// Opens one of the Recent files.
#[derive(Clone, PartialEq, Debug, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct OpenRecent {
    pub path: PathBuf,
}

/// Selects the Todo item on `line_number` while it still reads `raw`, and edits it when `edit`.
#[derive(Clone, PartialEq, Debug, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct SelectRow {
    /// The session revision the row was drawn at; a click on an older drawing is ignored.
    pub revision: u64,
    pub line_number: u32,
    pub raw: String,
    pub edit: bool,
}

/// Completes or reopens the Todo item on `line_number`, while it still reads `raw`.
#[derive(Clone, PartialEq, Debug, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct ToggleItem {
    /// The session revision the row was drawn at; a click on an older drawing is ignored.
    pub revision: u64,
    pub line_number: u32,
    pub raw: String,
}

/// The key context of the list while no row is being edited, for the list-only shortcuts.
pub const LIST_CONTEXT: &str = "TodoList";

pub fn bind_keys(cx: &mut App) {
    let list = Some(LIST_CONTEXT);
    cx.bind_keys([
        KeyBinding::new("cmd-o", Open, None),
        KeyBinding::new("cmd-q", Quit, None),
        KeyBinding::new("cmd-n", QuickAdd, None),
        KeyBinding::new("cmd-f", FocusQuery, None),
        // Text fields bind Escape themselves and pass it on; this covers everything else.
        KeyBinding::new("escape", Cancel, None),
        KeyBinding::new("cmd-z", UndoChange, list),
        KeyBinding::new("up", SelectPrevious, list),
        KeyBinding::new("down", SelectNext, list),
        KeyBinding::new("enter", EditItem, list),
        KeyBinding::new("space", ToggleComplete, list),
        KeyBinding::new("cmd-backspace", DeleteItem, list),
        KeyBinding::new("delete", DeleteItem, list),
    ]);
}

/// The menu bar, with `recent` under File > Open Recent.
pub fn menus(recent: &RecentFiles) -> Vec<Menu> {
    let recent_items = recent
        .paths()
        .iter()
        .map(|path| {
            let open = OpenRecent { path: path.clone() };
            MenuItem::action(path.display().to_string(), open)
        })
        .chain([
            MenuItem::separator(),
            MenuItem::action("Clear Menu", ClearRecent),
        ]);
    vec![
        Menu::new("Tuxedo").items([
            MenuItem::action("About Tuxedo", About),
            MenuItem::separator(),
            MenuItem::action("Quit Tuxedo", Quit),
        ]),
        Menu::new("File").items([
            MenuItem::action("Open…", Open),
            MenuItem::submenu(Menu::new("Open Recent").items(recent_items)),
        ]),
        Menu::new("Edit").items([
            MenuItem::action("Undo", UndoChange),
            MenuItem::separator(),
            MenuItem::os_action("Cut", input::Cut, OsAction::Cut),
            MenuItem::os_action("Copy", input::Copy, OsAction::Copy),
            MenuItem::os_action("Paste", input::Paste, OsAction::Paste),
            MenuItem::os_action("Select All", input::SelectAll, OsAction::SelectAll),
        ]),
        Menu::new("Item").items([
            MenuItem::action("Quick Add", QuickAdd),
            MenuItem::action("Find", FocusQuery),
            MenuItem::separator(),
            MenuItem::action("Edit", EditItem),
            MenuItem::action("Complete or Reopen", ToggleComplete),
            MenuItem::action("Delete", DeleteItem),
        ]),
    ]
}
