//! The app-level actions that must reach the window wherever focus is: Quit always asks the
//! window to close (the same request as its close button), and Escape works even when the
//! focused editor is scrolled out of the list and not rendered.

use gpui_kit::*;

use super::TodoWindow;
use crate::actions::{Cancel, Quit};

/// The app's one window, for the app-level actions.
struct MainWindow {
    handle: AnyWindowHandle,
    view: WeakEntity<TodoWindow>,
}

impl Global for MainWindow {}

/// Quit and Escape reach the window even when the focused element is not rendered (an editor
/// scrolled out of the list): Quit always asks the window to close, Escape works as in it.
/// Both run after the dispatch, which holds the window.
pub fn bind_app_actions(cx: &mut App) {
    cx.on_action(|_: &Quit, cx| {
        cx.defer(|cx| {
            if !with_window(cx, |this, window, cx| this.request_close(window, cx)) {
                cx.quit();
            }
        });
    });
    cx.on_action(|_: &Cancel, cx| {
        cx.defer(|cx| {
            with_window(cx, |this, window, cx| this.escape(window, cx));
        });
    });
}

/// Runs `f` on the open window; `false` when there is none.
fn with_window(
    cx: &mut App,
    f: impl FnOnce(&mut TodoWindow, &mut Window, &mut Context<TodoWindow>),
) -> bool {
    let Some(main) = cx.try_global::<MainWindow>() else {
        return false;
    };
    let view = main.view.clone();
    main.handle
        .update(cx, |_, window, cx| {
            view.update(cx, |this, cx| f(this, window, cx))
        })
        .is_ok_and(|updated| updated.is_ok())
}

/// Makes `window` the one the app-level actions reach.
pub(super) fn register(window: &Window, cx: &mut Context<TodoWindow>) {
    cx.set_global(MainWindow {
        handle: window.window_handle(),
        view: cx.entity().downgrade(),
    });
}
