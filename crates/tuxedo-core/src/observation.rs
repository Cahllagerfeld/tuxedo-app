//! Observation: accepting the open Todo file's disk contents after a change signal.
//!
//! Like every session operation it runs in three steps: a foreground
//! [`TodoSession::prepare_observe`] that captures the open file and its confirmed bytes without
//! I/O, a background [`ObserveRequest::execute`] that reads the file, and a foreground
//! [`TodoSession::accept_observed`] that decides what the read means.
//!
//! The confirmed bytes are what Tuxedo last read or wrote, so a signal caused by Tuxedo's own
//! write finds exactly those bytes on disk and changes nothing.

use std::path::{Path, PathBuf};

use crate::{parse_todo_text, CoreError, TodoFile, TodoSession};

/// A pending read of the open Todo file. Owns everything the background step needs.
#[derive(Debug, Clone)]
pub struct ObserveRequest {
    path: PathBuf,
    revision: u64,
    /// The confirmed source the read is compared with before anything is parsed.
    confirmed: String,
    /// Whether a missing file is final: set for the read that confirms an earlier
    /// [`Observed::Missing`].
    confirming_absence: bool,
}

/// What [`ObserveRequest::execute`] read, ready for [`TodoSession::accept_observed`].
#[derive(Debug)]
pub struct ObserveResult {
    revision: u64,
    read: Read,
}

#[derive(Debug)]
enum Read {
    /// The file holds the confirmed bytes; nothing was parsed.
    Unchanged,
    Changed(TodoFile),
    /// The file is absent, perhaps only for a moment (some editors delete before saving).
    Missing,
    Failed(CoreError),
}

/// What accepting an observed read did to the session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Observed {
    /// The file holds the confirmed bytes: nothing changed, Undo and the revision are kept.
    Unchanged,
    /// The file's new contents are confirmed; the revision advanced and Undo was cleared.
    Changed,
    /// The file is absent. Nothing changed: the caller rereads once more after another debounce,
    /// with [`ObserveRequest::confirming_absence`], before the absence counts as unavailable.
    Missing,
    /// The file cannot be read: the session entered the empty state (Undo cleared) and `warning`
    /// says why. Observation of this file ends.
    Unavailable { warning: String },
    /// The session moved on since the read was prepared; nothing was accepted.
    Stale,
}

impl TodoSession {
    /// Foreground step: the read to run for a change signal, or `None` in the empty state.
    /// Performs no I/O.
    pub fn prepare_observe(&self) -> Option<ObserveRequest> {
        self.file.as_ref().map(|file| ObserveRequest {
            path: file.path.clone(),
            revision: self.revision,
            confirmed: file.source.clone(),
            confirming_absence: false,
        })
    }

    /// Foreground step: accepts an observed read of the open file. Same bytes change nothing;
    /// other contents become the confirmed file; a first missing read changes nothing; any other
    /// read failure, or a confirmed absence, enters the empty state. A read prepared against an
    /// older revision is [`Observed::Stale`].
    pub fn accept_observed(&mut self, result: ObserveResult) -> Observed {
        if self.file.is_none() || self.revision != result.revision {
            return Observed::Stale;
        }
        match result.read {
            Read::Unchanged => Observed::Unchanged,
            Read::Changed(file) => {
                self.install(Some(file));
                Observed::Changed
            }
            Read::Missing => Observed::Missing,
            Read::Failed(error) => {
                self.install(None);
                Observed::Unavailable {
                    warning: error.to_string(),
                }
            }
        }
    }
}

impl ObserveRequest {
    /// The Todo file to observe.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Marks this read as the confirming one: a missing file is now final.
    pub fn confirming_absence(self) -> Self {
        Self {
            confirming_absence: true,
            ..self
        }
    }

    /// Background step: reads the Todo file and parses it only when its bytes differ from the
    /// confirmed source. Touches no session state.
    pub fn execute(self) -> ObserveResult {
        let path = &self.path;
        let read = match std::fs::read(path) {
            Ok(bytes) if bytes == self.confirmed.as_bytes() => Read::Unchanged,
            Ok(bytes) => match String::from_utf8(bytes) {
                Ok(text) => Read::Changed(parse_todo_text(path.clone(), &text)),
                Err(_) => Read::Failed(CoreError::InvalidUtf8 { path: path.clone() }),
            },
            Err(source)
                if source.kind() == std::io::ErrorKind::NotFound && !self.confirming_absence =>
            {
                Read::Missing
            }
            Err(source) => Read::Failed(CoreError::Io {
                path: path.clone(),
                source,
            }),
        };
        ObserveResult {
            revision: self.revision,
            read,
        }
    }
}
