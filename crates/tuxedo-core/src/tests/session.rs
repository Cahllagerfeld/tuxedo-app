//! The single-file session: opening, rereading, and what a switch does to pending work.

use std::fs;

use super::{applied, date, Fixture};
use crate::*;

#[test]
fn opening_another_file_clears_undo_and_refuses_results_prepared_before() {
    let mut f = Fixture::new("Buy milk\nSecond\n");
    assert_eq!(f.set_completion(1, true, "2030-01-02"), applied());
    assert!(f.session.can_undo());
    let pending = f
        .session
        .prepare_completion(f.target(2), true, date("2030-01-02"))
        .unwrap()
        .execute()
        .unwrap();

    let other = f.dir.path().join("b.txt");
    fs::write(&other, "Task B\n").unwrap();
    let revision = f.session.revision();
    f.open(&other).unwrap();
    assert!(!f.session.can_undo());
    assert!(f.session.revision() > revision);
    // The pending completion did change the file, so the caller is told to reread it.
    assert!(matches!(
        f.session.accept_write(pending),
        Err(CoreError::StaleWrite { .. })
    ));
    assert_eq!(
        f.session.file().unwrap().path,
        other.canonicalize().unwrap()
    );

    // A failed open leaves the open file as it was.
    let missing = f.dir.path().join("missing.txt");
    assert!(matches!(f.open(&missing), Err(CoreError::Io { .. })));
    assert_eq!(
        f.session.file().unwrap().path,
        other.canonicalize().unwrap()
    );
}

#[test]
fn a_reread_confirms_the_disk_and_clears_undo() {
    let mut f = Fixture::new("Buy milk\n");
    assert_eq!(f.set_completion(1, true, "2030-01-02"), applied());
    fs::write(&f.todo, "Edited elsewhere\n").unwrap();
    let file = f.session.prepare_reread().unwrap().execute().unwrap();
    f.session.accept_open(file);
    assert_eq!(f.items()[0].raw, "Edited elsewhere");
    assert!(!f.session.can_undo());

    f.session.close();
    assert!(f.session.file().is_none() && f.session.prepare_reread().is_none());
}

#[cfg(unix)]
#[test]
fn a_symlinked_file_is_written_through_the_link_and_the_link_survives() {
    let mut f = Fixture::new("Buy milk\n");
    let link = f.dir.path().join("link.txt");
    std::os::unix::fs::symlink(&f.todo, &link).unwrap();
    f.open(&link).unwrap();
    assert_eq!(
        f.session.file().unwrap().path,
        f.todo.canonicalize().unwrap()
    );

    assert_eq!(f.set_completion(1, true, "2030-01-02"), applied());
    assert_eq!(f.disk(), "x 2030-01-02 Buy milk\n");
    assert_eq!(f.undo(), applied());
    assert_eq!(f.disk(), "Buy milk\n");
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(fs::read_to_string(&link).unwrap(), "Buy milk\n");
}
