//! The serialized I/O pipeline. Every read and write of the Todo file is a [`Job`]; jobs run
//! strictly one at a time, in order. Each is prepared against the session when it starts (no
//! I/O), executed in the background, and its [`Outcome`] accepted into the session before the
//! next one starts. A write runs only against the file and revision it was prepared for; it is
//! never retargeted. No GPUI here: the document spawns the work and calls back.

use std::collections::VecDeque;
use std::path::PathBuf;

use tuxedo_core::{
    CoreError, ObserveResult, Observed, TodoFile, TodoSession, TodoWriteRequest, TodoWriteResult,
    TodoWriteStatus,
};

/// The open file and the session revision a job was prepared for.
pub type At = (PathBuf, u64);

/// Where `session` is now; `None` in the empty state.
pub fn at(session: &TodoSession) -> Option<At> {
    Some((session.file()?.path.clone(), session.revision()))
}

pub enum Job {
    Open(PathBuf),
    /// Rereads the open file after a write that landed but could not be accepted or confirmed.
    Reread,
    /// Observes the open file. `confirming` the absence seen at this file and revision: dropped
    /// when the session has moved on since.
    Observe {
        confirming: Option<At>,
    },
    /// A write prepared `at` this file and revision; discarded unless the session is still there.
    Write {
        request: TodoWriteRequest,
        origin: Origin,
        at: At,
    },
}

/// What a job does, for the questions the document asks about the queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Read,
    Observe,
    Write,
}

impl Job {
    fn kind(&self) -> Kind {
        match self {
            Job::Open(_) | Job::Reread => Kind::Read,
            Job::Observe { .. } => Kind::Observe,
            Job::Write { .. } => Kind::Write,
        }
    }
}

/// What started a write, so the window knows what to do with the typed text afterwards.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Origin {
    QuickAdd(String),
    /// A save of the raw-line editor's draft, by submission number.
    Edit(u64),
    /// A Deletion of the item with this description.
    Delete(String),
    Other,
}

pub enum Outcome {
    Opened {
        file: Result<TodoFile, CoreError>,
        reread: bool,
    },
    Observed(ObserveResult),
    Written(Result<TodoWriteResult, CoreError>, Origin),
    /// A write whose file or revision was gone by its turn; it never ran.
    Discarded(Origin),
}

/// What a refused write says; the session shows the file's current contents.
const CONFLICT: &str = "File changed elsewhere. Your change wasn't saved.";
/// What a write that never ran says.
pub const DISCARDED: &str = "Change discarded because the file changed.";

/// A job's background step. Owns everything it needs.
pub type Work = Box<dyn FnOnce() -> Outcome + Send>;

/// What accepting an [`Outcome`] did to the session.
#[derive(Debug, PartialEq, Eq)]
pub enum Accepted {
    /// A file is open; `switched` when it is another file than before.
    Opened {
        path: PathBuf,
        switched: bool,
    },
    /// A read failed. `closed` when the session entered the empty state because of it.
    OpenFailed {
        reason: String,
        closed: bool,
    },
    Observed(Observed),
    Written(WriteDone),
}

#[derive(Debug, PartialEq, Eq)]
pub struct WriteDone {
    pub origin: Origin,
    /// Whether the change reached the file (the typed text it came from is no longer needed).
    pub written: bool,
    /// A Conflict's or error's reason, or what an applied change adds.
    pub message: Option<String>,
}

#[derive(Default)]
pub struct Jobs {
    queue: VecDeque<Job>,
    running: Option<Kind>,
}

impl Jobs {
    pub fn push(&mut self, job: Job) {
        self.queue.push_back(job);
    }

    fn has(&self, kind: Kind) -> bool {
        self.running == Some(kind) || self.queue.iter().any(|job| job.kind() == kind)
    }

    /// Whether an ordinary observation (not a confirmation of an absence) is waiting.
    pub fn has_observe(&self) -> bool {
        self.queue
            .iter()
            .any(|job| matches!(job, Job::Observe { confirming: None }))
    }

    /// Whether a file is being opened or reread; a write prepared now could be obsolete.
    pub fn opening(&self) -> bool {
        self.has(Kind::Read)
    }

    /// Whether a submitted write has not settled yet.
    pub fn writing(&self) -> bool {
        self.has(Kind::Write)
    }

    /// Prepares the next job against `session`, unless one is running. Jobs with nothing left
    /// to do (a reread or observation without an open file, a confirmation for a file or
    /// revision that is gone) are dropped.
    pub fn start_next(&mut self, session: &TodoSession) -> Option<Work> {
        if self.running.is_some() {
            return None;
        }
        while let Some(job) = self.queue.pop_front() {
            let kind = job.kind();
            if let Some(work) = prepare(job, session) {
                self.running = Some(kind);
                return Some(work);
            }
        }
        None
    }

    /// Accepts the running job's outcome into `session`.
    pub fn accept(&mut self, session: &mut TodoSession, outcome: Outcome) -> Accepted {
        self.running = None;
        match outcome {
            Outcome::Opened { file: Ok(file), .. } => {
                let path = file.path.clone();
                let switched = session.file().map(|f| &f.path) != Some(&path);
                session.accept_open(file);
                Accepted::Opened { path, switched }
            }
            Outcome::Opened {
                file: Err(error),
                reread,
            } => {
                let closed = reread || session.file().is_none();
                if closed {
                    session.close();
                }
                Accepted::OpenFailed {
                    reason: error.to_string(),
                    closed,
                }
            }
            Outcome::Observed(result) => Accepted::Observed(session.accept_observed(result)),
            Outcome::Discarded(origin) => Accepted::Written(WriteDone {
                origin,
                written: false,
                message: Some(DISCARDED.to_owned()),
            }),
            Outcome::Written(result, origin) => {
                let accepted = result.and_then(|result| {
                    let notice = result.notice.clone();
                    session.accept_write(result).map(|status| (status, notice))
                });
                let (written, message) = match accepted {
                    Ok((TodoWriteStatus::Applied, notice)) => (true, notice),
                    Ok((TodoWriteStatus::Conflict, _)) => (false, Some(CONFLICT.to_owned())),
                    Err(error) => {
                        // The write landed (or may have) but is not in the session: reread
                        // before anything else, never retry.
                        let landed = matches!(error, CoreError::StaleWrite { .. });
                        if landed || matches!(error, CoreError::WriteUnconfirmed { .. }) {
                            self.queue.push_front(Job::Reread);
                        }
                        (landed, Some(error.to_string()))
                    }
                };
                Accepted::Written(WriteDone {
                    origin,
                    written,
                    message,
                })
            }
        }
    }
}

fn prepare(job: Job, session: &TodoSession) -> Option<Work> {
    Some(match job {
        Job::Open(path) => {
            let request = session.prepare_open(&path);
            Box::new(move || Outcome::Opened {
                file: request.execute(),
                reread: false,
            })
        }
        Job::Reread => {
            let request = session.prepare_reread()?;
            Box::new(move || Outcome::Opened {
                file: request.execute(),
                reread: true,
            })
        }
        Job::Observe { confirming } => {
            let mut request = session.prepare_observe()?;
            if let Some(confirming) = confirming {
                if at(session)? != confirming {
                    return None;
                }
                request = request.confirming_absence();
            }
            Box::new(move || Outcome::Observed(request.execute()))
        }
        Job::Write {
            request,
            origin,
            at: prepared,
        } => {
            if at(session) != Some(prepared) {
                return Some(Box::new(move || Outcome::Discarded(origin)));
            }
            Box::new(move || Outcome::Written(request.execute(), origin))
        }
    })
}

#[cfg(test)]
mod tests {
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
}
