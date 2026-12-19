//! The Tuxedo todo.txt engine: parsing, the single-file session with its write commands,
//! one-step Undo and external-change observation, and the Query. No UI dependencies.

mod atomic_file;
mod completion;
mod date;
mod error;
mod observation;
mod query;
mod recurrence;
mod session;
mod todo;
mod todo_edit;
mod todo_write;

pub use date::TodoDate;
pub use error::CoreError;
pub use observation::{ObserveRequest, ObserveResult, Observed};
pub use query::{Query, QueryError};
pub use session::{OpenRequest, TodoSession};
pub use todo::{DueCategory, TodoFile, TodoItem};
pub use todo_edit::TodoLine;
pub use todo_write::{TodoTarget, TodoWriteRequest, TodoWriteResult, TodoWriteStatus};

pub(crate) use todo::{parse_todo_text, LineEnding};

#[cfg(test)]
mod tests;
