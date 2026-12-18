//! Dev tool (feature `screenshot`): renders the window offscreen once the session has settled,
//! saves the frame, and quits.
//!
//! `TUXEDO_SCREENSHOT=out.png tuxedo`, optionally with
//! - `TUXEDO_APPEARANCE=light|dark`
//! - `TUXEDO_SELECT=<Workspace name>`: switch Workspaces the way a sidebar click does
//! - `TUXEDO_CLICK=<x>,<y>[;<x>,<y>...]`: left-click those window points in order, after any
//!   `TUXEDO_SELECT`, settling after each click
//! - `TUXEDO_SIDEBAR=hidden`
//! - `TUXEDO_DIALOG=create|edit|delete`: open a Workspace dialog last; `edit` and `delete` act
//!   on the displayed Workspace
//! - `TUXEDO_KEYS=<keys>`: focus the list, then press those space-separated keystrokes (such as
//!   `down down`) for the row cursor
//! - `TUXEDO_EDIT_ROW=<line>[!<text>]`: edit the row of that physical line in place; `!<text>`
//!   replaces its text, and a trailing `⏎` presses Enter
//! - `TUXEDO_DATE=due|t|creation`: open the date helper of the edited row (else of quick add) on
//!   that target
//! - `TUXEDO_QUICK_ADD=<text>`: type that line into quick add last, caret at the end (which
//!   opens autocomplete when its last word can complete); a trailing `⏎` presses Enter
//! - `TUXEDO_SCROLL=<px>`: scroll the List view, then hover near the card's top-right corner;
//!   `TUXEDO_SCROLL_AT=<x>,<y>` scrolls and hovers at that window point instead (the sidebar)
//! - `TUXEDO_FOCUS=query`: put the caret at the end of the query field (which opens the
//!   autocomplete popover when the last word can complete), after any clicks
//! - `TUXEDO_SIDEBAR_TOGGLE=<ms>`: toggle the sidebar last, then capture <ms> into its
//!   transition (the most recent frame drawn by then)
//! - `TUXEDO_EXTERNAL_EDIT=<ms>`: append a Todo item to the shown Todo file as another editor
//!   would (replacing it atomically), then capture <ms> later: Todo-file observation refreshes
//!   the List view and shows its notice. It writes the file, so point `TUXEDO_USER_DATA` at a
//!   throwaway catalogue
//!
//! `TUXEDO_USER_DATA` names the native data folder; `TUXEDO_ELECTRON_USER_DATA` names the
//! Electron import's source folder. Point both at throwaway copies to screenshot the import.

use std::time::Duration;

use gpui_kit::component::{Theme, ThemeMode};
use gpui_kit::*;

use crate::app::TuxedoApp;
use crate::workspace_ui;

/// In screenshot mode the window opens far offscreen, as GPUI's visual tests do, so the real
/// pointer and keyboard cannot interfere with the injected state.
pub fn window_bounds(size: Size<Pixels>, cx: &App) -> WindowBounds {
    if std::env::var_os("TUXEDO_SCREENSHOT").is_none() {
        return WindowBounds::centered(None, size, cx);
    }
    WindowBounds::Windowed(Bounds {
        origin: point(px(-10000.), px(-10000.)),
        size,
    })
}

/// Returns whether screenshot mode is on (the caller then leaves the app inactive).
pub fn schedule(window: AnyWindowHandle, root: Entity<TuxedoApp>, cx: &mut App) -> bool {
    let Some(path) = std::env::var_os("TUXEDO_SCREENSHOT") else {
        return false;
    };
    match std::env::var("TUXEDO_APPEARANCE").as_deref() {
        Ok("dark") => Theme::change(ThemeMode::Dark, None, cx),
        Ok("light") => Theme::change(ThemeMode::Light, None, cx),
        _ => {}
    }
    if std::env::var("TUXEDO_SIDEBAR").as_deref() == Ok("hidden") {
        root.update(cx, |app, cx| app.set_sidebar_open(false, cx));
    }
    cx.spawn(async move |cx| {
        let settle = async |cx: &mut AsyncApp, ms| {
            cx.background_executor()
                .timer(Duration::from_millis(ms))
                .await
        };
        // Session restoration runs on the background executor; wait for it (at most about 10 s),
        // then give a few frames time.
        for _ in 0..50 {
            let restoring = cx.update(|cx| {
                let session = root.read(cx).session().read(cx);
                matches!(session.state(), crate::model::SessionState::Restoring)
            });
            if !restoring {
                break;
            }
            settle(cx, 200).await;
        }
        settle(cx, 500).await;
        if let Ok(name) = std::env::var("TUXEDO_SELECT") {
            cx.update(|cx| {
                let session = root.read(cx).session().clone();
                session.update(cx, |model, cx| {
                    let id = model
                        .workspaces()
                        .iter()
                        .find(|w| w.name == name)
                        .map(|w| w.id.clone());
                    match id {
                        Some(id) => model.select(&id, cx),
                        None => eprintln!("tuxedo: no Workspace named {name}"),
                    }
                })
            });
            settle(cx, 1000).await;
        }
        for position in clicks() {
            cx.update_window(window, |_, window, cx| {
                let button = MouseButton::Left;
                let modifiers = Modifiers::default();
                window.dispatch_event(
                    PlatformInput::MouseMove(MouseMoveEvent {
                        position,
                        pressed_button: None,
                        modifiers,
                    }),
                    cx,
                );
                window.dispatch_event(
                    PlatformInput::MouseDown(MouseDownEvent {
                        button,
                        position,
                        modifiers,
                        click_count: 1,
                        first_mouse: false,
                    }),
                    cx,
                );
                window.dispatch_event(
                    PlatformInput::MouseUp(MouseUpEvent {
                        button,
                        position,
                        modifiers,
                        click_count: 1,
                    }),
                    cx,
                );
            })
            .ok();
            settle(cx, 1000).await;
        }
        if std::env::var("TUXEDO_FOCUS").as_deref() == Ok("query") {
            cx.update_window(window, |_, window, cx| {
                root.update(cx, |app, cx| app.focus_query(window, cx))
            })
            .ok();
            settle(cx, 500).await;
        }
        if let Some(offset) = std::env::var("TUXEDO_SCROLL")
            .ok()
            .and_then(|v| v.parse::<f32>().ok())
        {
            cx.update_window(window, |_, window, cx| {
                let size = window.viewport_size();
                // Inside the List view, just below the card's top edge, near its right corner.
                let position = std::env::var("TUXEDO_SCROLL_AT")
                    .ok()
                    .and_then(|v| parse_point(&v))
                    .unwrap_or(point(size.width - px(40.), px(52.)));
                let hover = |window: &mut Window, cx: &mut App| {
                    window.dispatch_event(
                        PlatformInput::MouseMove(MouseMoveEvent {
                            position,
                            pressed_button: None,
                            modifiers: Modifiers::default(),
                        }),
                        cx,
                    );
                };
                // GPUI hit-tests a scroll against the pointer, so move there first.
                hover(window, cx);
                window.dispatch_event(
                    PlatformInput::Scroll(ScrollEvent {
                        position,
                        delta: ScrollDelta::Pixels(point(px(0.), px(-offset))),
                        ..Default::default()
                    }),
                    cx,
                );
                hover(window, cx);
            })
            .ok();
            settle(cx, 500).await;
        }
        if let Some(ms) = std::env::var("TUXEDO_SIDEBAR_TOGGLE")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
        {
            cx.update(|cx| {
                root.update(cx, |app, cx| {
                    let open = app.sidebar_open();
                    app.set_sidebar_open(!open, cx);
                })
            });
            settle(cx, ms).await;
        }
        if let Some(ms) = std::env::var("TUXEDO_EXTERNAL_EDIT")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
        {
            let shown = cx.update(|cx| {
                let session = root.read(cx).session().read(cx);
                session.selected().map(|s| s.workspace.todo_file.clone())
            });
            match shown.map(|path| edit_externally(&path)) {
                Some(Ok(())) => {}
                Some(Err(error)) => eprintln!("tuxedo: could not edit the Todo file: {error}"),
                None => eprintln!("tuxedo: no Todo file is shown"),
            }
            settle(cx, ms).await;
        }
        if let Ok(dialog) = std::env::var("TUXEDO_DIALOG") {
            cx.update_window(window, |_, window, cx| {
                let session = root.read(cx).session().clone();
                let shown = session.read(cx).selected().map(|s| s.workspace.clone());
                match (dialog.as_str(), shown) {
                    ("create", _) => workspace_ui::open_create(session, window, cx),
                    ("edit", Some(workspace)) => {
                        workspace_ui::open_edit(session, &workspace, window, cx)
                    }
                    ("delete", Some(workspace)) => {
                        workspace_ui::open_delete(session, &workspace, window, cx)
                    }
                    _ => eprintln!("tuxedo: cannot open the {dialog} dialog"),
                }
            })
            .ok();
            settle(cx, 800).await;
        }
        if let Ok(keys) = std::env::var("TUXEDO_KEYS") {
            // `Keystroke::parse` wants text that outlives the window update; a dev tool can leak it.
            let keys: &'static str = Box::leak(keys.into_boxed_str());
            cx.update_window(window, |_, window, cx| {
                root.update(cx, |app, cx| app.focus_list(window, cx));
            })
            .ok();
            settle(cx, 300).await;
            cx.update_window(window, |_, window, cx| {
                for key in keys.split_whitespace() {
                    match Keystroke::parse(key).ok() {
                        Some(keystroke) => {
                            window.dispatch_keystroke(keystroke, cx);
                        }
                        None => eprintln!("tuxedo: bad keystroke {key}"),
                    }
                }
            })
            .ok();
            settle(cx, 500).await;
        }
        if let Ok(spec) = std::env::var("TUXEDO_EDIT_ROW") {
            cx.update_window(window, |_, window, cx| {
                root.update(cx, |app, cx| app.edit_row_for_screenshot(&spec, window, cx))
            })
            .ok();
            settle(cx, 800).await;
        }
        if let Ok(target) = std::env::var("TUXEDO_DATE") {
            cx.update_window(window, |_, window, cx| {
                root.update(cx, |app, cx| app.date_for_screenshot(&target, window, cx))
            })
            .ok();
            settle(cx, 800).await;
        }
        if let Ok(text) = std::env::var("TUXEDO_QUICK_ADD") {
            cx.update_window(window, |_, window, cx| {
                root.update(cx, |app, cx| {
                    app.quick_add_for_screenshot(&text, window, cx)
                })
            })
            .ok();
            settle(cx, 800).await;
        }
        // Draw the latest state now: with the display asleep the offscreen window gets no
        // frames, and capture reads the last drawn one. Twice, since anchored popups place
        // themselves on the frame after they measure their trigger.
        let result = cx.update_window(window, |_, window, cx| {
            for _ in 0..2 {
                window.refresh();
                window.draw(cx).clear(cx);
            }
            window.render_to_image()
        });
        match result {
            Ok(Ok(image)) => match image.save(&path) {
                Ok(()) => eprintln!("tuxedo: saved screenshot to {}", path.to_string_lossy()),
                Err(error) => eprintln!("tuxedo: could not save screenshot: {error}"),
            },
            Ok(Err(error)) | Err(error) => {
                eprintln!("tuxedo: could not render screenshot: {error}")
            }
        }
        cx.update(|cx| cx.quit());
    })
    .detach();
    true
}

/// Appends a Todo item through a temporary file renamed over the original, as editors save.
fn edit_externally(path: &std::path::Path) -> std::io::Result<()> {
    let mut contents = std::fs::read_to_string(path)?;
    if !contents.is_empty() && !contents.ends_with('\n') {
        contents.push('\n');
    }
    contents.push_str("(A) Reply to the review edited in another app +Tuxedo @desk\n");
    let temporary = path.with_extension("external-edit");
    std::fs::write(&temporary, contents)?;
    std::fs::rename(&temporary, path)
}

/// `TUXEDO_CLICK` window points, in logical pixels.
fn clicks() -> Vec<Point<Pixels>> {
    let Ok(value) = std::env::var("TUXEDO_CLICK") else {
        return Vec::new();
    };
    value.split(';').filter_map(parse_point).collect()
}

/// An `<x>,<y>` window point, in logical pixels.
fn parse_point(pair: &str) -> Option<Point<Pixels>> {
    let (x, y) = pair.split_once(',')?;
    Some(point(
        px(x.trim().parse().ok()?),
        px(y.trim().parse().ok()?),
    ))
}
