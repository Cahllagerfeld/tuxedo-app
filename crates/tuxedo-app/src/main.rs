//! Tuxedo: a desktop app for one todo.txt file at a time.
//!
//! `tuxedo [path]` opens `path`, or else the most recent of the Recent files.

mod actions;
mod document;
mod jobs;
mod list;
mod recent;
mod ui;
mod watcher;
mod window;

use std::path::PathBuf;

use gpui_kit::component::Theme;
use gpui_kit::*;

use actions::Quit;
use document::Options;
use recent::RecentFiles;
use window::TodoWindow;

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
            actions::bind_keys(cx);
            cx.on_action(|_: &Quit, cx| cx.quit());
            cx.on_window_closed(|cx, _| cx.quit()).detach();
            cx.set_menus(actions::menus(&recent));
            let window_options = WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some("Tuxedo".into()),
                    ..Default::default()
                }),
                window_bounds: Some(WindowBounds::centered(None, size(px(760.), px(720.)), cx)),
                ..Default::default()
            };
            let options = Options {
                recent_store: store,
                watch_files: true,
            };
            gpui_kit::open_window(window_options, cx, move |window, cx| {
                cx.new(|cx| TodoWindow::new(path, recent, options, window, cx))
            })
            .detach_and_log_err(cx);
            cx.activate(true);
        });
}
