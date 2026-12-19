//! The session: at most one open Todo file, its revision, and at most one Undo step.
//!
//! Every operation runs in three steps so I/O stays off the UI thread: a foreground `prepare_*`
//! that captures what the background step needs without I/O, a background `execute` that reads
//! (and for commands, writes) the file, and a foreground `accept_*` that installs the result.
//! The Todo commands (`todo_write`) and observation (`observation`) add `impl TodoSession`
//! blocks and reach the state through the `pub(crate)` items below.

use std::path::{Path, PathBuf};

use crate::todo::read_todo_file;
use crate::todo_write::UndoStep;
use crate::{CoreError, TodoFile, TodoTarget};

#[derive(Debug, Clone, Default)]
pub struct TodoSession {
    pub(crate) file: Option<TodoFile>,
    /// Advances whenever the open file or its confirmed contents change. Commands capture it at
    /// admission and are refused as stale when it moved.
    pub(crate) revision: u64,
    /// The one Undo step, valid only for the open file's current contents.
    pub(crate) undo: Option<UndoStep>,
}

impl TodoSession {
    pub fn new() -> Self {
        Self::default()
    }

    /// The open Todo file as last read or written, or `None` in the empty state.
    pub fn file(&self) -> Option<&TodoFile> {
        self.file.as_ref()
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn can_undo(&self) -> bool {
        self.undo.is_some()
    }

    /// The command target for the Todo item at `index` in the open file's `items`.
    pub fn target(&self, index: usize) -> Option<TodoTarget> {
        let item = self.file.as_ref()?.items.get(index)?;
        Some(TodoTarget {
            revision: self.revision,
            line_number: item.line_number,
            expected_raw: item.raw.clone(),
        })
    }

    /// Foreground step: the read that opens the Todo file at `path`. Performs no I/O.
    pub fn prepare_open(&self, path: &Path) -> OpenRequest {
        OpenRequest {
            path: path.to_path_buf(),
        }
    }

    /// Foreground step: rereads the open file, as after a write that could not be confirmed or
    /// whose result could not be accepted. `None` in the empty state. Performs no I/O.
    pub fn prepare_reread(&self) -> Option<OpenRequest> {
        self.file.as_ref().map(|file| self.prepare_open(&file.path))
    }

    /// Foreground step: makes a loaded file the open one. The disk may hold changes this session
    /// never confirmed, so the revision advances and Undo is cleared. Callers that may have
    /// several opens in flight are responsible for dropping stale ones.
    pub fn accept_open(&mut self, file: TodoFile) {
        self.file = Some(file);
        self.revision += 1;
        self.undo = None;
    }

    /// Enters the empty state, as when the open file can no longer be read.
    pub fn close(&mut self) {
        self.install(None);
    }

    /// Replaces the confirmed file. The revision advances and Undo is cleared unless the new file
    /// is the same path with the same contents.
    pub(crate) fn install(&mut self, file: Option<TodoFile>) {
        let same = match (&self.file, &file) {
            (Some(old), Some(new)) => old.path == new.path && old.source == new.source,
            (None, None) => true,
            _ => false,
        };
        if !same {
            self.undo = None;
            self.revision += 1;
        }
        self.file = file;
    }

    /// The open file's path when `revision` is current, else [`CoreError::StaleCommand`].
    pub(crate) fn current_path(&self, revision: u64) -> Result<PathBuf, CoreError> {
        match &self.file {
            Some(file) if revision == self.revision => Ok(file.path.clone()),
            _ => Err(CoreError::StaleCommand),
        }
    }
}

/// A pending read of one Todo file. Owns everything the background step needs.
#[derive(Debug, Clone)]
pub struct OpenRequest {
    path: PathBuf,
}

impl OpenRequest {
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Background step: resolves the path once (symlinks and relative parts) and reads and
    /// parses the file there. The file's `path` is the resolved one, so every later read, write
    /// and observation addresses the real file and a symlink stays a symlink. Touches no
    /// session state.
    pub fn execute(self) -> Result<TodoFile, CoreError> {
        let path = std::fs::canonicalize(&self.path).map_err(|source| CoreError::Io {
            path: self.path.clone(),
            source,
        })?;
        read_todo_file(&path)
    }
}
