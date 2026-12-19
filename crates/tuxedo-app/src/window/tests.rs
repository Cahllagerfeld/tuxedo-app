//! Interaction rules the core cannot show: how Enter and Escape end an edit, that a draft
//! survives reloads, Conflicts and navigation, that lines the editor would alter are refused, and
//! that the selection follows its item.

use std::path::{Path, PathBuf};

use gpui_kit::{Entity, Keystroke, TestAppContext, VisualTestContext};

use super::editing::{DRAFT_HINT, UNEDITABLE};
use super::TodoWindow;
use crate::actions::SelectView;
use crate::document::Options;
use crate::recent::RecentFiles;
use crate::views::View;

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

fn notice(view: &Entity<TodoWindow>, cx: &mut VisualTestContext) -> Option<String> {
    view.read_with(cx, |this, cx| {
        this.document.read(cx).notice().map(str::to_owned)
    })
}

fn editing(view: &Entity<TodoWindow>, cx: &mut VisualTestContext) -> bool {
    view.read_with(cx, |this, _| this.list.editing.is_some())
}

/// Types `keys` without letting background work (the file's jobs) run.
fn press_without_running(keys: &'static str, cx: &mut VisualTestContext) {
    let window = cx.update(|window, _| window.window_handle());
    for key in keys.split(' ') {
        cx.cx
            .dispatch_keystroke(window, Keystroke::parse(key).unwrap());
    }
}

#[gpui_kit::test]
fn lines_the_editor_would_alter_are_refused_and_an_unchanged_save_writes_nothing(
    cx: &mut TestAppContext,
) {
    let (_dir, path) = todo_file("Buy\tmilk\nb\nc\r");
    let (view, cx) = open(&path, cx);
    let revision = |view: &Entity<TodoWindow>, cx: &mut VisualTestContext| {
        view.read_with(cx, |this, cx| this.document.read(cx).session().revision())
    };

    cx.simulate_keystrokes("enter");
    assert!(!editing(&view, cx));
    assert_eq!(notice(&view, cx).as_deref(), Some(UNEDITABLE));
    cx.simulate_keystrokes("down down enter");
    assert!(!editing(&view, cx));
    assert_eq!(notice(&view, cx).as_deref(), Some(UNEDITABLE));

    let before = revision(&view, cx);
    cx.simulate_keystrokes("up enter enter");
    assert!(!editing(&view, cx));
    assert_eq!(
        revision(&view, cx),
        before,
        "an unchanged save writes nothing"
    );
    assert_eq!(std::fs::read(&path).unwrap(), b"Buy\tmilk\nb\nc\r");
}

#[gpui_kit::test]
fn a_draft_survives_a_conflict_and_navigation_until_enter_or_escape(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" typed");

    // Another program changes the same line first: the save is refused and the draft stays.
    std::fs::write(&path, "a\nb elsewhere\n").unwrap();
    cx.simulate_keystrokes("enter");
    assert!(editing(&view, cx));
    assert_eq!(typed(&view, cx), "b typed");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb elsewhere\n");

    // Switching views would end it: the editor stays open and says how to end it.
    cx.dispatch_action(SelectView { view: View::Today });
    assert!(editing(&view, cx));
    assert_eq!(typed(&view, cx), "b typed");
    assert_eq!(notice(&view, cx).as_deref(), Some(DRAFT_HINT));
    assert!(view.read_with(cx, |this, _| this.list.view() == &View::Inbox));

    // Escape is the way to let it go; the file keeps the other program's line.
    cx.simulate_keystrokes("escape");
    assert!(!editing(&view, cx));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb elsewhere\n");
}

#[gpui_kit::test]
fn typing_while_a_save_runs_cannot_change_what_it_saves(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" one");

    press_without_running("enter space t w o escape", cx);
    assert_eq!(typed(&view, cx), "b one");
    assert!(
        editing(&view, cx),
        "Escape cannot discard a draft that is being saved"
    );

    cx.run_until_parked();
    assert!(!editing(&view, cx));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb one\n");
}

#[gpui_kit::test]
fn the_selection_follows_its_item_through_a_reload_of_a_filtered_list(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a +Home\nb +Work\nc +Home\nd +Home\n");
    let (view, cx) = open(&path, cx);
    cx.dispatch_action(SelectView {
        view: View::Project("Home".into()),
    });
    cx.simulate_keystrokes("down");

    // "a" is completed elsewhere and leaves the open rows above the selected "c".
    std::fs::write(&path, "x a +Home\nb +Work\nc +Home\nd +Home\n").unwrap();
    view.update(cx, |this, cx| {
        this.document
            .update(cx, |document, cx| document.observe(cx))
    });
    cx.run_until_parked();

    cx.simulate_keystrokes("cmd-backspace");
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "x a +Home\nb +Work\nd +Home\n"
    );
}
