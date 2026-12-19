//! Interaction rules the core cannot show: how Enter and Escape end an edit, that a draft
//! survives reloads, Conflicts and navigation, that lines the editor would alter are refused, and
//! that the selection follows its item.

use std::path::{Path, PathBuf};

use gpui_kit::{Action, Entity, Keystroke, TestAppContext, VisualTestContext};

use super::editing::{DETACHED, DRAFT_HINT, UNEDITABLE};
use super::TodoWindow;
use crate::actions::{EditItem, OpenRecent, Quit, SelectView};
use crate::document::Options;
use crate::jobs::DISCARDED;
use crate::recent::RecentFiles;
use crate::views::View;

fn open<'a>(
    path: &Path,
    cx: &'a mut TestAppContext,
) -> (Entity<TodoWindow>, &'a mut VisualTestContext) {
    cx.update(|cx| {
        gpui_kit::init(cx);
        crate::actions::bind_keys(cx);
        super::bind_app_actions(cx);
    });
    let recent_store = Some(path.with_file_name("recent.json"));
    let path = Some(path.to_path_buf());
    let (view, cx) = cx.add_window_view(|window, cx| {
        // Watching stays off: file events would make the tests' timing nondeterministic.
        let options = Options {
            recent_store,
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
fn a_reload_detaches_an_edit_so_it_cannot_overwrite_a_look_alike(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\nb\nc\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" typed");

    // Another program removes the edited "b"; the other "b" now has its line number and text.
    std::fs::write(&path, "a\nb\nc\n").unwrap();
    view.update(cx, |this, cx| {
        this.document
            .update(cx, |document, cx| document.observe(cx))
    });
    cx.run_until_parked();
    assert_eq!(typed(&view, cx), "b typed");

    cx.simulate_keystrokes("enter");
    assert!(editing(&view, cx));
    let error = view.read_with(cx, |this, _| this.list.editing.clone().unwrap().error);
    assert_eq!(error.as_deref(), Some(DETACHED));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb\nc\n");

    cx.simulate_keystrokes("escape");
    assert!(!editing(&view, cx));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb\nc\n");
}

#[gpui_kit::test]
fn nothing_can_be_typed_while_the_window_waits_to_close(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down");

    // A completion is still pending when an (unchanged) edit opens and Quit is chosen.
    press_without_running("space enter", cx);
    assert!(editing(&view, cx));
    dispatch_without_running(Quit, cx);
    assert!(view.read_with(cx, |this, _| this.closing));
    press_without_running("x", cx);
    assert_eq!(typed(&view, cx), "b");
    assert!(view.read_with(cx, |this, cx| !this.quick_add_input.read(cx).is_editable()));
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

/// Dispatches `action` without letting background work (the file's jobs) run.
fn dispatch_without_running(action: impl Action, cx: &mut VisualTestContext) {
    cx.update(|window, cx| window.dispatch_action(action.boxed_clone(), cx));
}

fn editable(view: &Entity<TodoWindow>, cx: &mut VisualTestContext) -> bool {
    view.read_with(cx, |this, cx| this.edit_input.read(cx).is_editable())
}

#[gpui_kit::test]
fn edit_during_an_edit_only_focuses_it_keeping_the_text_and_the_lock(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" typed");
    dispatch_without_running(EditItem, cx);
    assert_eq!(typed(&view, cx), "b typed");

    press_without_running("enter", cx);
    dispatch_without_running(EditItem, cx);
    press_without_running("x", cx);
    assert_eq!(typed(&view, cx), "b typed");
    assert!(
        !editable(&view, cx),
        "the pending save keeps the editor locked"
    );

    cx.run_until_parked();
    assert!(!editing(&view, cx));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb typed\n");
}

#[gpui_kit::test]
fn a_failed_quick_add_keeps_its_text_and_reason_across_a_file_switch(cx: &mut TestAppContext) {
    let (dir, path) = todo_file("a\nb\n");
    let other = dir.path().join("other.txt");
    std::fs::write(&other, "z\n").unwrap();
    let (view, cx) = open(&path, cx);

    // A completion runs first and moves the revision on, so the Quick add queued behind it is
    // discarded; the Open queued after both waits for them.
    press_without_running("space cmd-n m i l k enter", cx);
    dispatch_without_running(
        OpenRecent {
            path: other.clone(),
        },
        cx,
    );
    cx.run_until_parked();

    view.read_with(cx, |this, cx| {
        let document = this.document.read(cx);
        let opened = &document.session().file().unwrap().path;
        assert_eq!(opened, &other.canonicalize().unwrap());
        assert_eq!(document.notice(), Some(DISCARDED));
        assert_eq!(this.quick_add_input.read(cx).value(), "milk");
    });
    assert!(!std::fs::read_to_string(&path).unwrap().contains("milk"));
    assert_eq!(std::fs::read_to_string(&other).unwrap(), "z\n");
}

#[gpui_kit::test]
fn quit_with_a_typed_draft_keeps_the_window_open(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down enter");
    cx.simulate_input(" typed");

    assert_eq!(notice(&view, cx), None);
    cx.dispatch_action(Quit);
    cx.run_until_parked();
    assert_eq!(notice(&view, cx).as_deref(), Some(DRAFT_HINT));
    assert!(
        !cx.simulate_close(),
        "the close button follows the same rule"
    );
    assert!(editing(&view, cx));
    assert_eq!(typed(&view, cx), "b typed");
    assert_eq!(notice(&view, cx).as_deref(), Some(DRAFT_HINT));
    assert!(view.read_with(cx, |this, _| !this.closing && !this.may_close));
}

#[gpui_kit::test]
fn a_reload_clears_the_selection_so_delete_cannot_hit_a_look_alike(cx: &mut TestAppContext) {
    let (_dir, path) = todo_file("a\nb\nb\nc\n");
    let (view, cx) = open(&path, cx);
    cx.simulate_keystrokes("down");

    // Another program removes the selected "b"; the other "b" now has its line number and text.
    std::fs::write(&path, "a\nb\nc\n").unwrap();
    view.update(cx, |this, cx| {
        this.document
            .update(cx, |document, cx| document.observe(cx))
    });
    cx.run_until_parked();

    cx.simulate_keystrokes("cmd-backspace");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "a\nb\nc\n");
}
