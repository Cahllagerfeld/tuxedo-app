//! Unit tests, one module per topic. The shared fixture opens a real temporary Todo file.

mod atomic_file;
mod observation;
mod query;
mod session;
mod todo;
mod todo_delete;
mod todo_edit;
mod todo_write;

use std::fs;
use std::path::{Path, PathBuf};

use crate::*;

/// A session with `a.txt`, holding the given contents, open in a temporary directory.
struct Fixture {
    session: TodoSession,
    todo: PathBuf,
    dir: tempfile::TempDir,
}

/// What one command did, in a comparable shape.
#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    Applied(Option<String>),
    Conflict(String),
    Invalid(String),
    Stale,
}

fn applied() -> Outcome {
    Outcome::Applied(None)
}

fn invalid(message: &str) -> Outcome {
    Outcome::Invalid(message.to_owned())
}

fn date(value: &str) -> TodoDate {
    TodoDate::parse(value).unwrap()
}

impl Fixture {
    fn new(contents: &str) -> Self {
        Self::with_bytes(contents.as_bytes())
    }

    fn with_bytes(contents: &[u8]) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let todo = dir.path().join("a.txt");
        fs::write(&todo, contents).unwrap();
        let mut fixture = Self {
            session: TodoSession::new(),
            todo,
            dir,
        };
        fixture.open(&fixture.todo.clone()).unwrap();
        fixture
    }

    /// Opens `path` through the three steps, running the read on another thread.
    fn open(&mut self, path: &Path) -> Result<(), CoreError> {
        let request = self.session.prepare_open(path);
        let file = std::thread::spawn(move || request.execute())
            .join()
            .unwrap()?;
        self.session.accept_open(file);
        Ok(())
    }

    fn disk(&self) -> String {
        fs::read_to_string(&self.todo).unwrap()
    }

    fn items(&self) -> &[TodoItem] {
        &self.session.file().unwrap().items
    }

    /// A target for the displayed item on physical line `line`.
    fn target(&self, line: u32) -> TodoTarget {
        let index = self
            .items()
            .iter()
            .position(|i| i.line_number == line)
            .unwrap();
        self.session.target(index).unwrap()
    }

    fn set_completion(&mut self, line: u32, completed: bool, today: &str) -> Outcome {
        let target = self.target(line);
        self.run_completion(target, completed, today)
    }

    fn run_completion(&mut self, target: TodoTarget, completed: bool, today: &str) -> Outcome {
        let request = self
            .session
            .prepare_completion(target, completed, date(today));
        self.finish(request)
    }

    fn undo(&mut self) -> Outcome {
        let request = self.session.prepare_undo();
        self.finish(request)
    }

    /// Executes on another thread (proving the request is `Send`) and accepts the result.
    fn finish(&mut self, request: Result<TodoWriteRequest, CoreError>) -> Outcome {
        let result = request.and_then(|request| {
            std::thread::spawn(move || request.execute())
                .join()
                .unwrap()
        });
        match result {
            Ok(result) => {
                let notice = result.notice.clone();
                match self.session.accept_write(result).unwrap() {
                    TodoWriteStatus::Applied => Outcome::Applied(notice),
                    TodoWriteStatus::Conflict => Outcome::Conflict(notice.unwrap()),
                }
            }
            Err(CoreError::InvalidCommand { message }) => Outcome::Invalid(message),
            Err(CoreError::StaleCommand) => Outcome::Stale,
            Err(error) => panic!("unexpected error: {error}"),
        }
    }
}
