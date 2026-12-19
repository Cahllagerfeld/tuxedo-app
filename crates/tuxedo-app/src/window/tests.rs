//! Interaction rules the core cannot show: how Enter and Escape end an edit, and that a reload
//! while editing keeps what was typed.

use std::path::{Path, PathBuf};

use gpui_kit::{Entity, TestAppContext, VisualTestContext};

use super::TodoWindow;
use crate::document::Options;
use crate::recent::RecentFiles;

fn open<'a>(
    path: &Path,
    cx: &'a mut TestAppContext,
) -> (Entity<TodoWindow>, &'a mut VisualTestContext) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        crate::actions::bind_keys(cx);
    });
    let path = Some(path.to_path_buf());
    let (view, cx) = cx.add_window_view(|window, cx| {
        let options = Options {
            recent_store: None,
            watch_files: false,
        };
        TodoWindow::new(path, RecentFiles::default(), options, window, cx)
    });
    cx.run_until_parked();
    (view, cx)
}

fn typed(view: &Entity<TodoWindow>, cx: &mut VisualTestContext) -> String {
    view.read_with(cx, |this, cx| this.edit_input.read(cx).value().to_string())
}

fn todo_file(contents: &str) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("todo.txt");
    std::fs::write(&path, contents).unwrap();
    (dir, path)
}

#[gpui_kit::test]
fn enter_saves_an_edit_and_escape_cancels_it_without_writing(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);

    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" more");
    assert_eq!(typed(&view, cx), "b more");
    cx.simulate_keystrokes("escape");
    cx.run_until_parked();
    assert!(view.read_with(cx, |this, _| this.list.editing.is_none()));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb\n");

    cx.simulate_keystrokes("enter");
    cx.simulate_input("!");
    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    assert!(view.read_with(cx, |this, _| this.list.editing.is_none()));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb!\n");
}

#[gpui_kit::test]
fn a_reload_during_an_edit_keeps_the_typed_line(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" typed");

    std::fs::write(&path, "a changed\nb\n").unwrap();
    view.update(cx, |this, cx| {
        this.document
            .update(cx, |document, cx| document.observe(cx))
    });
    cx.run_until_parked();
    assert_eq!(typed(&view, cx), "b typed");

    cx.simulate_keystrokes("enter");
    cx.run_until_parked();
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "a changed\nb typed\n"
    );
}
