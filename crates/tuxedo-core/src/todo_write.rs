//! Todo-file commands: create, edit, complete/reopen or delete one Todo item, and Undo the last
//! change.
//!
//! Each command runs in three steps: a foreground `prepare_*` that checks the session and
//! captures owned expectations without I/O, a background [`TodoWriteRequest::execute`] that
//! rereads the file, refuses with a Conflict when what the command depends on changed, and
//! atomically replaces it, and a foreground [`TodoSession::accept_write`] that installs the
//! result. Every line the command does not change keeps its bytes, line ending included.

use std::fs;
use std::path::{Path, PathBuf};

use crate::atomic_file::atomic_replace;
use crate::completion::set_completion_line;
use crate::recurrence::plan_recurring_completion;
use crate::todo::parse_raw_lines;
use crate::todo_edit::{EditorChange, EditorPlan};
use crate::{parse_todo_text, CoreError, LineEnding, TodoDate, TodoFile, TodoLine, TodoSession};

/// The Todo item a command addresses, captured when the command is admitted
/// (see [`TodoSession::target`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoTarget {
    /// The session revision the target was read from.
    pub revision: u64,
    /// 1-based physical line.
    pub line_number: u32,
    /// The line as displayed, without its line ending.
    pub expected_raw: String,
}

/// The one Undo step: restores `before` when the file still holds exactly `after`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct UndoStep {
    path: PathBuf,
    before: Vec<u8>,
    after: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TodoWriteStatus {
    /// The change was written.
    Applied,
    /// The file changed on disk; nothing was written and the session now shows the current file.
    Conflict,
}

/// A prepared Todo-file command. Owns everything the background step needs.
#[derive(Debug, Clone)]
pub struct TodoWriteRequest {
    /// The open Todo file when the command was prepared.
    path: PathBuf,
    /// The session revision the command was prepared against; acceptance refuses any other.
    revision: u64,
    command: TodoCommand,
}

#[derive(Debug, Clone)]
enum TodoCommand {
    Completion {
        target: TodoTarget,
        completed: bool,
        today: TodoDate,
    },
    Undo {
        step: UndoStep,
    },
    /// Creation or editing; `kept` is the Undo step an unchanged edit leaves in place.
    Editor {
        change: Box<EditorChange>,
        kept: Option<UndoStep>,
    },
    Delete {
        target: TodoTarget,
    },
}

/// What a command did, ready for [`TodoSession::accept_write`].
#[derive(Debug, Clone)]
pub struct TodoWriteResult {
    pub status: TodoWriteStatus,
    /// A message for the person: why a Conflict refused the command, or what an Applied
    /// command adds (such as the next occurrence, or an unsupported Repeat rule).
    pub notice: Option<String>,
    file: TodoFile,
    undo: Option<UndoStep>,
    revision: u64,
    /// Whether the file on disk was replaced.
    written: bool,
}

fn invalid(message: &str) -> CoreError {
    CoreError::InvalidCommand {
        message: message.to_owned(),
    }
}

/// Whether `raw` is exactly one Todo item's line, as a displayed item's raw text always is.
fn is_item_line(raw: &str) -> bool {
    let parsed = parse_raw_lines(raw);
    parsed.items.len() == 1 && parsed.skipped.is_empty() && !raw.contains('\n')
}

impl TodoSession {
    /// Foreground step: appends `line` (from [`TodoLine::new_item`]) to the open file, as long as
    /// the file still holds the contents confirmed now. Performs no I/O.
    pub fn prepare_create(&self, line: TodoLine) -> Result<TodoWriteRequest, CoreError> {
        if line.editing {
            return Err(invalid("Invalid Todo item."));
        }
        let expected = self
            .file
            .as_ref()
            .map(|file| file.source.clone())
            .unwrap_or_default();
        self.prepare_editor(self.revision, EditorChange::Create { expected, line })
    }

    /// Foreground step: replaces only the target's physical line with `line` (from
    /// [`TodoLine::edit_of`]), keeping its position and line ending. Completing an open item this
    /// way generates a recurring successor dated `today`. Performs no I/O.
    pub fn prepare_edit(
        &self,
        target: TodoTarget,
        line: TodoLine,
        today: TodoDate,
    ) -> Result<TodoWriteRequest, CoreError> {
        if !line.editing || !is_item_line(&target.expected_raw) {
            return Err(invalid("Invalid Todo item target."));
        }
        let revision = target.revision;
        self.prepare_editor(
            revision,
            EditorChange::Edit {
                target,
                line,
                today,
            },
        )
    }

    /// Foreground step: completes (recording `today`) or reopens the target. Performs no I/O.
    pub fn prepare_completion(
        &self,
        target: TodoTarget,
        completed: bool,
        today: TodoDate,
    ) -> Result<TodoWriteRequest, CoreError> {
        let path = self.current_path(target.revision)?;
        if !is_item_line(&target.expected_raw) {
            return Err(invalid("Invalid Todo item target."));
        }
        Ok(TodoWriteRequest {
            path,
            revision: target.revision,
            command: TodoCommand::Completion {
                target,
                completed,
                today,
            },
        })
    }

    /// Foreground step: removes the target's physical line with its line ending. Performs no
    /// I/O.
    pub fn prepare_delete(&self, target: TodoTarget) -> Result<TodoWriteRequest, CoreError> {
        let path = self.current_path(target.revision)?;
        if !is_item_line(&target.expected_raw) {
            return Err(invalid("Invalid Todo item target."));
        }
        Ok(TodoWriteRequest {
            path,
            revision: target.revision,
            command: TodoCommand::Delete { target },
        })
    }

    /// Foreground step: captures the Undo step. Performs no I/O.
    pub fn prepare_undo(&self) -> Result<TodoWriteRequest, CoreError> {
        let step = self
            .undo
            .clone()
            .ok_or_else(|| invalid("There is no change to undo."))?;
        Ok(TodoWriteRequest {
            path: self.current_path(self.revision)?,
            revision: self.revision,
            command: TodoCommand::Undo { step },
        })
    }

    /// Foreground step: installs the result's file and Undo step. A result prepared against an
    /// older revision is refused: as [`CoreError::StaleWrite`] when it changed the file, so the
    /// caller must reread it (see [`TodoSession::prepare_reread`]), and as
    /// [`CoreError::StaleCommand`] when nothing was written.
    pub fn accept_write(&mut self, result: TodoWriteResult) -> Result<TodoWriteStatus, CoreError> {
        if let (Err(_), true) = (self.current_path(result.revision), result.written) {
            return Err(CoreError::StaleWrite {
                path: result.file.path,
            });
        }
        self.current_path(result.revision)?;
        self.install(Some(result.file));
        self.undo = result.undo;
        Ok(result.status)
    }

    fn prepare_editor(
        &self,
        revision: u64,
        change: EditorChange,
    ) -> Result<TodoWriteRequest, CoreError> {
        Ok(TodoWriteRequest {
            path: self.current_path(revision)?,
            revision,
            command: TodoCommand::Editor {
                change: Box::new(change),
                kept: self.undo.clone(),
            },
        })
    }
}

impl TodoWriteRequest {
    /// Background step: rereads the Todo file, checks the expectations, and atomically replaces
    /// the file. Touches no session state.
    pub fn execute(self) -> Result<TodoWriteResult, CoreError> {
        let path = self.path;
        let before = fs::read(&path).map_err(|source| CoreError::Io {
            path: path.clone(),
            source,
        })?;
        let current = parse(&path, before.clone())?;
        let revision = self.revision;
        let result = |file, undo, status, notice| TodoWriteResult {
            status,
            notice,
            file,
            undo,
            revision,
            written: false,
        };
        let conflict = |file, notice: &str| {
            Ok(result(
                file,
                None,
                TodoWriteStatus::Conflict,
                Some(notice.to_owned()),
            ))
        };
        const ITEM_CHANGED: &str = "The Todo item changed on disk. Review its current contents.";
        let (after, notice, kept) = match self.command {
            TodoCommand::Completion {
                target,
                completed,
                today,
            } => {
                let Some(item) = current.items.iter().find(|item| target.matches(item)) else {
                    return conflict(current, ITEM_CHANGED);
                };
                let raw = set_completion_line(item, completed, today).map_err(invalid)?;
                let (raw, notice) = if completed {
                    let index = item.line_number as usize - 1;
                    let ending = ending_str(current.lines[index].ending);
                    let first = current.lines.first().map(|l| ending_str(l.ending));
                    let plan = plan_recurring_completion(
                        item,
                        raw,
                        today,
                        ending,
                        first.filter(|e| !e.is_empty()),
                    )
                    .map_err(invalid)?;
                    (plan.raw, plan.notice)
                } else {
                    (raw, None)
                };
                let after = replace_line(&current, target.line_number, &raw);
                (after.into_bytes(), notice, None)
            }
            TodoCommand::Undo { step } => {
                if step.path != path || step.after != before {
                    return conflict(
                        current,
                        "The Todo file changed on disk. Undo is no longer available.",
                    );
                }
                if let Some(changed) = replace(&path, &step.before, &before, revision)? {
                    return Ok(changed);
                }
                let file = parse(&path, step.before)?;
                return Ok(TodoWriteResult {
                    written: true,
                    ..result(file, None, TodoWriteStatus::Applied, None)
                });
            }
            TodoCommand::Editor { change, kept } => match change.plan(&current).map_err(invalid)? {
                EditorPlan::Conflict(message) => return conflict(current, message),
                EditorPlan::Write { contents, notice } => (contents.into_bytes(), notice, kept),
            },
            TodoCommand::Delete { target } => {
                if !current.items.iter().any(|item| target.matches(item)) {
                    return conflict(current, ITEM_CHANGED);
                }
                let after = delete_line(&current, target.line_number);
                (after.into_bytes(), None, None)
            }
        };
        if after == before {
            // Nothing to write; the previous Undo step still matches the file.
            let undo = kept.filter(|step| step.after == before);
            return Ok(result(current, undo, TodoWriteStatus::Applied, notice));
        }
        if let Some(changed) = replace(&path, &after, &before, revision)? {
            return Ok(changed);
        }
        let undo = UndoStep {
            path: path.clone(),
            before,
            after: after.clone(),
        };
        let file = parse(&path, after)?;
        Ok(TodoWriteResult {
            written: true,
            ..result(file, Some(undo), TodoWriteStatus::Applied, notice)
        })
    }
}

impl TodoTarget {
    /// Whether `item` is still the target: the same physical line with the same text.
    pub(crate) fn matches(&self, item: &crate::TodoItem) -> bool {
        item.line_number == self.line_number && item.raw == self.expected_raw
    }
}

pub(crate) fn ending_str(ending: LineEnding) -> &'static str {
    match ending {
        LineEnding::Lf => "\n",
        LineEnding::CrLf => "\r\n",
        LineEnding::None => "",
    }
}

/// The file's source with physical line `line_number` replaced by `raw`, keeping that line's
/// ending, the leading BOM, and every other byte.
pub(crate) fn replace_line(file: &TodoFile, line_number: u32, raw: &str) -> String {
    let mut out = String::with_capacity(file.source.len() + raw.len());
    out.push_str(file.bom());
    for line in &file.lines {
        let text = if line.line_number == line_number {
            raw
        } else {
            &line.text
        };
        out.push_str(text);
        out.push_str(ending_str(line.ending));
    }
    out
}

/// The file's source without physical line `line_number` and its ending. A leading BOM is the
/// file's, so it stays even when line 1 goes. Deleting an unterminated final line leaves the
/// previous line's ending in place, so no remaining line's bytes change.
fn delete_line(file: &TodoFile, line_number: u32) -> String {
    let mut out = String::with_capacity(file.source.len());
    out.push_str(file.bom());
    for line in file.lines.iter().filter(|l| l.line_number != line_number) {
        out.push_str(&line.text);
        out.push_str(ending_str(line.ending));
    }
    out
}

/// Atomically replaces `path` with `after` while it still holds `before`; otherwise nothing is
/// written and the Conflict result showing the current file is returned.
fn replace(
    path: &Path,
    after: &[u8],
    before: &[u8],
    revision: u64,
) -> Result<Option<TodoWriteResult>, CoreError> {
    if atomic_replace(path, after, file_mode(path)?, before)? {
        return Ok(None);
    }
    let current = fs::read(path).map_err(|source| CoreError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    Ok(Some(TodoWriteResult {
        status: TodoWriteStatus::Conflict,
        notice: Some("The Todo file changed on disk. Review its current contents.".to_owned()),
        file: parse(path, current)?,
        undo: None,
        revision,
        written: false,
    }))
}

fn parse(path: &Path, bytes: Vec<u8>) -> Result<TodoFile, CoreError> {
    let text = String::from_utf8(bytes).map_err(|_| CoreError::InvalidUtf8 {
        path: path.to_path_buf(),
    })?;
    Ok(parse_todo_text(path.to_path_buf(), &text))
}

/// The file's current permission bits, so a replacement keeps them.
fn file_mode(path: &Path) -> Result<u32, CoreError> {
    let metadata = fs::metadata(path).map_err(|source| CoreError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    #[cfg(unix)]
    let mode = std::os::unix::fs::PermissionsExt::mode(&metadata.permissions()) & 0o7777;
    #[cfg(not(unix))]
    let mode = {
        let _ = metadata;
        0o644
    };
    Ok(mode)
}
