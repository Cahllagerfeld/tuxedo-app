//! Todo-item creation and editing as typed todo.txt lines.
//!
//! A Todo item is a line of text: quick add appends a typed line and in-place editing replaces
//! one. [`TodoLine::new_item`] and [`TodoLine::edit_of`] validate the typed text; only a
//! validated line reaches [`crate::TodoSession::prepare_create`] and
//! [`crate::TodoSession::prepare_edit`], whose requests run through
//! [`crate::TodoWriteRequest::execute`] like every other Todo-file command.

use crate::recurrence::{plan_recurring_completion, GENERATION_MARKER};
use crate::todo::{creation_date_offset, parse_raw_lines};
use crate::todo_write::{ending_str, replace_line};
use crate::{TodoDate, TodoFile, TodoItem, TodoTarget};

const EMPTY: &str = "Type a Todo item.";
const ONE_LINE: &str = "A Todo item is one line.";
const INVALID_DATE: &str = "Use a valid date in YYYY-MM-DD format.";
const NO_DESCRIPTION: &str = "Add a description besides Projects, Contexts, and metadata.";
const COMPLETION_DATE_REQUIRED: &str =
    "A completed Todo item keeps its Completion date: x YYYY-MM-DD.";

/// A validated todo.txt line for a new Todo item or an edit of one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoLine {
    raw: String,
    item: TodoItem,
    /// Which rules validated the line: editing keeps completed lines without a Completion date.
    pub(crate) editing: bool,
}

/// The typed text as the line to write, byte for byte: one line, not blank. Trailing whitespace
/// stays too, since it can be syntax (`(A) ` and `x ` are incomplete prefixes, not text).
fn typed_line(typed: &str) -> Result<&str, &'static str> {
    if typed.contains(['\n', '\r']) {
        return Err(ONE_LINE);
    }
    if typed.trim().is_empty() {
        return Err(EMPTY);
    }
    Ok(typed)
}

/// Parses one line as a Todo item that has a plain description.
fn parse_item(raw: &str) -> Result<TodoItem, &'static str> {
    let file = parse_raw_lines(raw);
    if !file.skipped.is_empty() {
        return Err(INVALID_DATE);
    }
    let item = file.items.into_iter().next().ok_or(EMPTY)?;
    if item.edit.description.is_empty() {
        return Err(NO_DESCRIPTION);
    }
    Ok(item)
}

impl TodoLine {
    /// A new Todo item typed as `typed`. Without a Creation date it gets `today`'s where the
    /// parser reads one (after `x`, the Completion date, and the Priority); nothing else is
    /// rewritten. A completed item needs its Completion date.
    pub fn new_item(typed: &str, today: TodoDate) -> Result<Self, &'static str> {
        let line = typed_line(typed)?;
        let item = parse_item(line)?;
        if item.completed && item.completion_date.is_none() {
            return Err(COMPLETION_DATE_REQUIRED);
        }
        let mut raw = line.to_owned();
        if item.creation_date.is_none() {
            raw.insert_str(creation_date_offset(line), &format!("{today} "));
        }
        let item = parse_item(&raw)?;
        Ok(Self {
            raw,
            item,
            editing: false,
        })
    }

    /// `original` edited to `typed`, kept as typed (trailing whitespace dropped; text equal to
    /// the original line keeps it byte for byte).
    /// An item that becomes completed needs a Completion date, and a recorded one cannot be
    /// removed while the item stays completed; completed items that never had one stay
    /// editable.
    pub fn edit_of(typed: &str, original: &TodoItem) -> Result<Self, &'static str> {
        let raw = if typed == original.raw {
            typed.to_owned()
        } else {
            typed_line(typed)?.to_owned()
        };
        let item = parse_item(&raw)?;
        let dateless = item.completed && item.completion_date.is_none();
        if dateless && (!original.completed || original.completion_date.is_some()) {
            return Err(COMPLETION_DATE_REQUIRED);
        }
        Ok(Self {
            raw,
            item,
            editing: true,
        })
    }

    /// The line that will be written.
    pub fn raw(&self) -> &str {
        &self.raw
    }

    /// The Priority a recurring successor takes: the leading one, else a one-letter `pri:`.
    fn saved_priority(&self) -> Option<char> {
        self.item.priority.or_else(|| {
            let value = self.item.metadata_value("pri")?;
            let mut chars = value.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) if c.is_ascii_uppercase() => Some(c),
                _ => None,
            }
        })
    }
}

/// The edited line for `item`: the app-owned successor-generated marker survives even when the
/// typed line dropped it.
fn edit_line(item: &TodoItem, line: &TodoLine) -> String {
    let marker = format!("{GENERATION_MARKER}:");
    let kept = line
        .item
        .metadata
        .iter()
        .any(|(k, _)| k == GENERATION_MARKER);
    if kept || !item.metadata.iter().any(|(k, _)| k == GENERATION_MARKER) {
        return line.raw.clone();
    }
    std::iter::once(line.raw.as_str())
        .chain(
            item.edit
                .metadata
                .iter()
                .filter(|t| t.starts_with(&marker))
                .map(String::as_str),
        )
        .collect::<Vec<_>>()
        .join(" ")
}

/// Appends one physical line, keeping every byte (a leading BOM included) and
/// the file's first line ending (LF when it has none).
fn append_line(file: &TodoFile, raw: &str) -> String {
    let source = &file.source;
    if file.lines.is_empty() {
        // Empty, or only a BOM, which stays first.
        return format!("{source}{raw}");
    }
    let newline = file
        .lines
        .first()
        .map(|line| ending_str(line.ending))
        .filter(|e| !e.is_empty())
        .unwrap_or("\n");
    if source.ends_with('\n') {
        format!("{source}{raw}{newline}")
    } else {
        format!("{source}{newline}{raw}")
    }
}

/// A Todo-item editor command, planned against the file read in the background step.
#[derive(Debug, Clone)]
pub(crate) enum EditorChange {
    /// Appends when the file still holds exactly the confirmed contents.
    Create { expected: String, line: TodoLine },
    /// Replaces the target's line when it still holds the expected raw text.
    Edit {
        target: TodoTarget,
        line: TodoLine,
        today: TodoDate,
    },
}

/// What an editor command does to the current file.
pub(crate) enum EditorPlan {
    Conflict(&'static str),
    Write {
        contents: String,
        notice: Option<String>,
    },
}

impl EditorChange {
    pub(crate) fn plan(&self, file: &TodoFile) -> Result<EditorPlan, &'static str> {
        match self {
            Self::Create { expected, line } => Ok(if file.source == *expected {
                EditorPlan::Write {
                    contents: append_line(file, line.raw()),
                    notice: None,
                }
            } else {
                EditorPlan::Conflict("The Todo file changed on disk. Review its current contents.")
            }),
            Self::Edit {
                target,
                line,
                today,
            } => {
                let item = file.items.iter().find(|item| target.matches(item));
                let Some(item) = item else {
                    return Ok(EditorPlan::Conflict(
                        "The Todo item changed on disk. Review its current contents.",
                    ));
                };
                let fields = &line.item;
                if fields.completed
                    && fields.completion_date.is_none()
                    && (!item.completed || item.completion_date.is_some())
                {
                    return Err(COMPLETION_DATE_REQUIRED);
                }
                let raw = edit_line(item, line);
                let (raw, notice) = if fields.completed && !item.completed {
                    // The successor takes the saved Priority, not the source line's.
                    let source = TodoItem {
                        priority: line.saved_priority(),
                        ..item.clone()
                    };
                    let index = item.line_number as usize - 1;
                    let ending = ending_str(file.lines[index].ending);
                    let first = file.lines.first().map(|l| ending_str(l.ending));
                    let plan = plan_recurring_completion(
                        &source,
                        raw,
                        *today,
                        ending,
                        first.filter(|e| !e.is_empty()),
                    )?;
                    (plan.raw, plan.notice)
                } else {
                    (raw, None)
                };
                Ok(EditorPlan::Write {
                    contents: replace_line(file, item.line_number, &raw),
                    notice,
                })
            }
        }
    }
}
