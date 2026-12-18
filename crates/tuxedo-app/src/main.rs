mod app;
mod command_queue;
mod completion_field;
mod model;
mod observation;
mod query_ui;
mod saved_view_commands;
mod saved_views_ui;
#[cfg(feature = "screenshot")]
mod screenshot;
mod session;
mod theme;
mod todo_commands;
mod todo_line_ui;
mod todo_projection;
mod todo_row;
mod workspace_commands;
mod workspace_switcher;
mod workspace_ui;

use gpui_kit::component::TitleBar;
use gpui_kit::*;

fn main() {
    gpui_kit::application()
        .with_assets(gpui_kit::assets::AllAssets)
        .run(|cx| {
            gpui_kit::init(cx);
            theme::load_fonts(cx);
            app::bind_keys(cx);
            let window_size = size(px(1200.), px(780.));
            #[cfg(feature = "screenshot")]
            let bounds = screenshot::window_bounds(window_size, cx);
            #[cfg(not(feature = "screenshot"))]
            let bounds = WindowBounds::centered(None, window_size, cx);
            let options = WindowOptions {
                window_bounds: Some(bounds),
                window_min_size: Some(size(px(640.), px(400.))),
                ..TitleBar::window_options()
            };
            // The window opens asynchronously; its builder installs the menu bar, so the menus
            // exist before the window shows.
            let window = gpui_kit::open_window(options, cx, |window, cx| {
                theme::init(window, cx);
                let root = cx.new(|cx| app::TuxedoApp::new(window, cx));
                app::install_menu(&root, cx);
                root
            });
            cx.spawn(async move |cx| {
                let (_window, _root) = window.await.expect("failed to open the Tuxedo window");
                cx.update(|cx| {
                    #[cfg(feature = "screenshot")]
                    if screenshot::schedule(_window, _root, cx) {
                        return;
                    }
                    cx.activate(true);
                });
            })
            .detach();
        });
}
