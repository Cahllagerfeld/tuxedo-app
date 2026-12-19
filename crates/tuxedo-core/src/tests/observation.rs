//! Observation acceptance against real temporary files.

use std::fs;

use super::{applied, Fixture};
use crate::*;

/// A session with `contents` open and an Undo step, which only an external change may clear.
fn opened(contents: &str) -> Fixture {
    let mut f = Fixture::new(contents);
    assert_eq!(f.set_completion(1, true, "2030-01-02"), applied());
    assert!(f.session.can_undo());
    f
}

fn observe(session: &mut TodoSession) -> Observed {
    let request = session.prepare_observe().expect("a file is open");
    session.accept_observed(request.execute())
}

#[test]
fn observed_reads_are_accepted_by_their_bytes() {
    // Tuxedo's own write: the disk holds exactly the confirmed bytes, so nothing changes.
    let mut f = opened("Plan release\nShip it\n");
    let revision = f.session.revision();
    assert_eq!(observe(&mut f.session), Observed::Unchanged);
    assert_eq!(f.session.revision(), revision);
    assert!(f.session.can_undo());

    // Other bytes are confirmed, even when they parse to the same Todo items.
    let own = fs::read_to_string(&f.todo).unwrap();
    fs::write(&f.todo, own.replace('\n', "\r\n")).unwrap();
    assert_eq!(observe(&mut f.session), Observed::Changed);
    assert!(!f.session.can_undo(), "an external change clears Undo");
    assert_eq!(f.session.revision(), revision + 1);

    // A changed Todo item is confirmed and shown.
    fs::write(&f.todo, "Plan release\nShip it\nWrite notes\n").unwrap();
    assert_eq!(observe(&mut f.session), Observed::Changed);
    assert_eq!(f.items().len(), 3);
    assert_eq!(f.session.revision(), revision + 2);
}

#[test]
fn a_missing_todo_file_is_unavailable_only_when_a_second_read_confirms_it() {
    let mut f = opened("Plan release\n");
    let revision = f.session.revision();
    fs::remove_file(&f.todo).unwrap();
    // One missing read changes nothing: an editor may be between deleting and saving.
    assert_eq!(observe(&mut f.session), Observed::Missing);
    assert_eq!(f.session.revision(), revision);
    assert!(f.session.can_undo());

    // Recreated before the confirming read: the new contents are simply accepted.
    fs::write(&f.todo, "Plan release carefully\n").unwrap();
    let request = f.session.prepare_observe().unwrap().confirming_absence();
    assert_eq!(
        f.session.accept_observed(request.execute()),
        Observed::Changed
    );

    // Still missing on the confirming read: the empty state with a warning.
    fs::remove_file(&f.todo).unwrap();
    assert_eq!(observe(&mut f.session), Observed::Missing);
    let request = f.session.prepare_observe().unwrap().confirming_absence();
    let Observed::Unavailable { warning } = f.session.accept_observed(request.execute()) else {
        panic!("expected Unavailable");
    };
    assert!(warning.contains("a.txt"), "{warning}");
    assert!(f.session.file().is_none() && !f.session.can_undo());
    assert!(
        f.session.prepare_observe().is_none(),
        "the empty state observes nothing"
    );
}

#[test]
fn an_undecodable_todo_file_is_unavailable_at_once() {
    let mut f = opened("Plan release\n");
    fs::write(&f.todo, b"\xff\xfe not UTF-8\n").unwrap();
    assert!(matches!(
        observe(&mut f.session),
        Observed::Unavailable { .. }
    ));
    assert!(f.session.file().is_none());
}

#[test]
fn a_read_prepared_before_the_session_moved_is_stale() {
    let mut f = opened("Plan release\n");
    let request = f.session.prepare_observe().unwrap();
    fs::write(&f.todo, "Changed elsewhere\n").unwrap();
    let result = request.execute();
    let other = f.dir.path().join("b.txt");
    fs::write(&other, "Task B\n").unwrap();
    f.open(&other).unwrap();
    let revision = f.session.revision();
    assert_eq!(f.session.accept_observed(result), Observed::Stale);
    assert_eq!(
        f.session.file().unwrap().path,
        other.canonicalize().unwrap()
    );
    assert_eq!(f.session.revision(), revision);
}
