//! Tuxedo: a desktop app for one todo.txt file at a time.
//!
//! `tuxedo [path]` opens `path`, or else the most recent of the Recent files.

mod app;
mod recent;
mod row;
mod row_view;
mod watcher;

use std::path::PathBuf;

use gpui_kit::component::input;
use gpui_kit::component::Theme;
use gpui_kit::*;

use app::*;
use recent::RecentFiles;

fn main() {
    let store = RecentFiles::default_store();
    let recent = store.as_deref().map(RecentFiles::load).unwrap_or_default();
    let path = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .or_else(|| recent.paths().first().cloned());

    gpui_kit::application()
        .with_assets(gpui_kit::assets::Assets)
        .run(move |cx| {
            gpui_kit::init(cx);
            Theme::sync_system_appearance(None, cx);
            bind_keys(cx);
            cx.on_action(|_: &Quit, cx| cx.quit());
            cx.on_window_closed(|cx, _| cx.quit()).detach();
            cx.set_menus(menus(&recent));
            let options = WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some("Tuxedo".into()),
                    ..Default::default()
                }),
                window_bounds: Some(WindowBounds::centered(None, size(px(760.), px(720.)), cx)),
                ..Default::default()
            };
            let options_for_window = Options {
                recent_store: store,
                watch_files: true,
            };
            gpui_kit::open_window(options, cx, move |window, cx| {
                cx.new(|cx| TodoWindow::new(path, recent, options_for_window, window, cx))
            })
            .detach_and_log_err(cx);
            cx.activate(true);
        });
}

/// The keyboard shortcuts. List-only keys apply while the list has focus and no row is edited.
pub fn bind_keys(cx: &mut App) {
    let list = Some(LIST_CONTEXT);
    cx.bind_keys([
        KeyBinding::new("cmd-o", Open, None),
        KeyBinding::new("cmd-q", Quit, None),
        KeyBinding::new("cmd-n", QuickAdd, None),
        KeyBinding::new("cmd-f", FocusQuery, None),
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
