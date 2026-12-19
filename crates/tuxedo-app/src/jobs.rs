//! The serialized I/O pipeline. Every read and write of the Todo file is a [`Job`]; jobs run
//! strictly one at a time, in order. Each is prepared against the session when it starts (no
//! I/O), executed in the background, and its [`Outcome`] accepted into the session before the
//! next one starts. No GPUI here: the document spawns the work and calls back.

use std::collections::VecDeque;
use std::path::PathBuf;

use tuxedo_core::{
    CoreError, ObserveResult, Observed, TodoFile, TodoSession, TodoWriteRequest, TodoWriteResult,
    TodoWriteStatus,
};

pub enum Job {
    Open(PathBuf),
    /// Rereads the open file after a write that landed but could not be accepted or confirmed.
    Reread,
    Observe {
        confirming_absence: bool,
    },
    Write(TodoWriteRequest, Origin),
}

/// What started a write, so the window knows what to do with the typed text afterwards.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Origin {
    QuickAdd(String),
    Edit,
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
}

/// What a refused write says; the session shows the file's current contents.
const CONFLICT: &str = "File changed elsewhere. Your change wasn't saved.";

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
    running: bool,
}

impl Jobs {
    pub fn push(&mut self, job: Job) {
        self.queue.push_back(job);
    }

    pub fn has_observe(&self) -> bool {
        self.queue
            .iter()
            .any(|job| matches!(job, Job::Observe { .. }))
    }

    /// Prepares the next job against `session`, unless one is running. Jobs with nothing left
    /// to do (a reread or observation without an open file) are dropped.
    pub fn start_next(&mut self, session: &TodoSession) -> Option<Work> {
        if self.running {
            return None;
        }
        while let Some(job) = self.queue.pop_front() {
            if let Some(work) = prepare(job, session) {
                self.running = true;
                return Some(work);
            }
        }
        None
    }

    /// Accepts the running job's outcome into `session`.
    pub fn accept(&mut self, session: &mut TodoSession, outcome: Outcome) -> Accepted {
        self.running = false;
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
        Job::Observe { confirming_absence } => {
            let mut request = session.prepare_observe()?;
            if confirming_absence {
                request = request.confirming_absence();
            }
            Box::new(move || Outcome::Observed(request.execute()))
        }
        Job::Write(request, origin) => {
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

    #[test]
    fn a_write_that_lands_after_the_session_moved_on_counts_and_rereads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        std::fs::write(&path, "a\nb\n").unwrap();
        let (mut jobs, mut session) = (Jobs::default(), TodoSession::new());
        jobs.push(Job::Open(path.clone()));
        run_next(&mut jobs, &mut session);

        let today = TodoDate::parse("2026-12-19").unwrap();
        let target = session.target(0).unwrap();
        let request = session.prepare_completion(target, true, today).unwrap();
        jobs.push(Job::Write(request, Origin::Other));
        let work = jobs.start_next(&session).unwrap();
        // While the write runs nothing else starts, and the session moves on underneath it.
        jobs.push(Job::Observe {
            confirming_absence: false,
        });
        assert!(jobs.start_next(&session).is_none());
        let reopened = session.prepare_open(&path).execute().unwrap();
        session.accept_open(reopened);

        let accepted = jobs.accept(&mut session, work());
        assert!(matches!(
            accepted,
            Accepted::Written(WriteDone { written: true, .. })
        ));
        assert!(matches!(
            run_next(&mut jobs, &mut session),
            Accepted::Opened {
                switched: false,
                ..
            }
        ));
        assert!(session.file().unwrap().items[0].completed);
        assert_eq!(
            run_next(&mut jobs, &mut session),
            Accepted::Observed(Observed::Unchanged)
        );
    }
}
