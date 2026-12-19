//! The job queue against real files: ordering, discarded writes and dropped confirmations.

use super::*;
use tuxedo_core::TodoDate;

/// Runs the next job to completion, as the document does on its executors.
fn run_next(jobs: &mut Jobs, session: &mut TodoSession) -> Accepted {
    let work = jobs.start_next(session).expect("a job is queued");
    jobs.accept(session, work())
}

fn todo_file(dir: &tempfile::TempDir, name: &str, contents: &str) -> PathBuf {
    let path = dir.path().join(name);
    std::fs::write(&path, contents).unwrap();
    path
}

fn completion(session: &TodoSession, index: usize) -> Job {
    let today = TodoDate::parse("2026-12-19").unwrap();
    let target = session.target(index).unwrap();
    Job::Write {
        request: session.prepare_completion(target, true, today).unwrap(),
        origin: Origin::Other,
        at: at(session).unwrap(),
    }
}

fn discarded() -> Accepted {
    Accepted::Written(WriteDone {
        origin: Origin::Other,
        written: false,
        message: Some(DISCARDED.to_owned()),
    })
}

#[test]
fn a_write_queued_while_another_file_opens_never_runs() {
    let dir = tempfile::tempdir().unwrap();
    let a = todo_file(&dir, "a.txt", "a\n");
    let b = todo_file(&dir, "b.txt", "b\n");
    let (mut jobs, mut session) = (Jobs::default(), TodoSession::new());
    jobs.push(Job::Open(a.clone()));
    run_next(&mut jobs, &mut session);

    jobs.push(Job::Open(b.clone()));
    let open_b = jobs.start_next(&session).unwrap();
    assert!(jobs.opening());
    jobs.push(completion(&session, 0));
    assert!(matches!(
        jobs.accept(&mut session, open_b()),
        Accepted::Opened { switched: true, .. }
    ));

    assert_eq!(run_next(&mut jobs, &mut session), discarded());
    assert!(!jobs.writing());
    assert_eq!(std::fs::read_to_string(&a).unwrap(), "a\n");
    assert_eq!(std::fs::read_to_string(&b).unwrap(), "b\n");
}

#[test]
fn of_two_writes_queued_together_the_second_is_discarded_and_undo_survives() {
    let dir = tempfile::tempdir().unwrap();
    let path = todo_file(&dir, "todo.txt", "a\nb\n");
    let (mut jobs, mut session) = (Jobs::default(), TodoSession::new());
    jobs.push(Job::Open(path.clone()));
    run_next(&mut jobs, &mut session);

    jobs.push(completion(&session, 0));
    jobs.push(completion(&session, 1));
    // An observation waiting behind them runs only after both.
    jobs.push(Job::Observe { confirming: None });
    assert!(matches!(
        run_next(&mut jobs, &mut session),
        Accepted::Written(WriteDone { written: true, .. })
    ));
    assert_eq!(run_next(&mut jobs, &mut session), discarded());
    assert_eq!(
        run_next(&mut jobs, &mut session),
        Accepted::Observed(Observed::Unchanged)
    );
    let file = session.file().unwrap();
    assert!(file.items[0].completed && !file.items[1].completed);
    assert!(session.can_undo());
}

#[test]
fn a_confirmation_queued_behind_a_read_that_finds_the_file_is_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let path = todo_file(&dir, "todo.txt", "a\n");
    let (mut jobs, mut session) = (Jobs::default(), TodoSession::new());
    jobs.push(Job::Open(path.clone()));
    run_next(&mut jobs, &mut session);

    // An absence was seen; its confirmation waits behind an ordinary read.
    let confirming = Some((at(&session).unwrap(), jobs.presence()));
    jobs.push(Job::Observe { confirming: None });
    jobs.push(Job::Observe { confirming });
    assert_eq!(
        run_next(&mut jobs, &mut session),
        Accepted::Observed(Observed::Unchanged)
    );
    assert!(jobs.start_next(&session).is_none());
}
