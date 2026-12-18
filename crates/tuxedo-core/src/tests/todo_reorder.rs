//! Todo-item reordering against real temporary files, porting the reorder cases of
//! `packages/backend/src/todo-mutations.spec.ts`.

use std::fs;
use std::path::PathBuf;

use super::{workspace_json, ID_A};
use crate::*;

struct Fixture {
    session: WorkspaceSession,
    catalogue: PathBuf,
    todo: PathBuf,
    _dir: tempfile::TempDir,
}

#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    Applied,
    Conflict(String),
    Invalid(String),
    Stale,
}

impl Fixture {
    fn new(contents: &str) -> Self {
        let dir = super::temp_dir();
        let todo = dir.path().join("todo.txt");
        fs::write(&todo, contents).unwrap();
        let catalogue = dir.path().join("workspaces.json");
        let workspace = workspace_json(ID_A, "A", todo.to_str().unwrap());
        let json =
            format!(r#"{{"version":1,"active_workspace_id":"{ID_A}","workspaces":[{workspace}]}}"#);
        fs::write(&catalogue, json).unwrap();
        let mut session = WorkspaceSession::new(load_catalogue(&catalogue).unwrap());
        session.open(ID_A).unwrap();
        Self {
            session,
            catalogue,
            todo,
            _dir: dir,
        }
    }

    fn disk(&self) -> String {
        fs::read_to_string(&self.todo).unwrap()
    }

    fn target(&self, line: u32) -> TodoTarget {
        let file = &self.session.selected().unwrap().file;
        let raw = file.items.iter().find(|i| i.line_number == line);
        TodoTarget {
            workspace_id: ID_A.to_owned(),
            revision: self.session.revision(),
            line_number: line,
            expected_raw: raw.map_or_else(String::new, |item| item.raw.clone()),
        }
    }

    fn reorder(&mut self, line: u32, displayed: &[u32], to: usize) -> Outcome {
        let target = self.target(line);
        self.run(target, displayed, to)
    }

    fn run(&mut self, target: TodoTarget, displayed: &[u32], to: usize) -> Outcome {
        let request = self
            .session
            .prepare_reorder(&self.catalogue, &target, displayed, to);
        self.finish(request)
    }

    fn finish(&mut self, request: Result<TodoWriteRequest, CoreError>) -> Outcome {
        match request.and_then(TodoWriteRequest::execute) {
            Ok(result) => {
                let notice = result.notice.clone();
                match self.session.accept_todo_write(result).unwrap() {
                    TodoWriteStatus::Applied => Outcome::Applied,
                    TodoWriteStatus::Conflict => Outcome::Conflict(notice.unwrap()),
                }
            }
            Err(CoreError::InvalidCommand { message }) => Outcome::Invalid(message),
            Err(CoreError::StaleCommand) => Outcome::Stale,
            Err(error) => panic!("unexpected error: {error}"),
        }
    }

    fn undo(&mut self) -> Outcome {
        let request = self.session.prepare_undo(&self.catalogue);
        self.finish(request)
    }
}

#[test]
fn displayed_items_move_among_their_positions_and_undo_restores_the_file() {
    // (initial, displayed lines, moved line, to, expected)
    let cases: &[(&str, &[u32], u32, usize, &str)] = &[
        // The TS parity case: the hidden item, the blank and the Skipped line stay, and each
        // position keeps its line ending.
        (
            "First\r\n\n2026-13-01 Invalid\nx Hidden\r\nLast",
            &[1, 5],
            5,
            0,
            "Last\r\n\n2026-13-01 Invalid\nx Hidden\r\nFirst",
        ),
        // Down past a hidden item: the others shift up into the freed positions.
        ("A\nB\nHidden\nC\n", &[1, 2, 4], 1, 2, "B\nC\nHidden\nA\n"),
        // Up by one.
        ("A\nB\nC\n", &[1, 2, 3], 3, 1, "A\nC\nB\n"),
        // A BOM stays at the start of the file.
        ("\u{feff}A\r\nB", &[1, 2], 2, 0, "\u{feff}B\r\nA"),
        // Only that one BOM: a U+FEFF anywhere else is line text and moves with its line.
        (
            "\u{feff}\u{feff}A\n\u{feff}B\n",
            &[1, 2],
            2,
            0,
            "\u{feff}\u{feff}B\n\u{feff}A\n",
        ),
    ];
    for &(initial, displayed, line, to, expected) in cases {
        let mut f = Fixture::new(initial);
        assert_eq!(
            f.reorder(line, displayed, to),
            Outcome::Applied,
            "{initial:?}"
        );
        assert_eq!(f.disk(), expected, "{initial:?}");
        assert_eq!(f.session.selected().unwrap().file.source, expected);
        assert_eq!(f.session.undo_label(), Some("Undo reordering"));
        assert_eq!(f.undo(), Outcome::Applied);
        assert_eq!(f.disk(), initial, "{initial:?}");
    }
}

#[test]
fn any_external_change_is_a_conflict_that_shows_the_file_and_clears_undo() {
    let mut f = Fixture::new("A\nB\nC\n");
    assert_eq!(f.reorder(2, &[1, 2, 3], 0), Outcome::Applied);
    // Even a change outside the displayed items: the order was read from the old file.
    fs::write(&f.todo, "B\nA\nC\nAdded elsewhere\n").unwrap();
    assert_eq!(
        f.reorder(1, &[1, 2, 3], 2),
        Outcome::Conflict("The Todo file changed on disk. Review its current contents.".into())
    );
    assert_eq!(f.disk(), "B\nA\nC\nAdded elsewhere\n");
    assert_eq!(f.session.selected().unwrap().file.items.len(), 4);
    assert!(!f.session.can_undo());
}

#[test]
fn positions_that_do_not_match_the_confirmed_file_are_refused_without_writing() {
    let initial = "A\n\n2026-13-01 Invalid\nB\nC\n";
    let invalid = "Invalid Todo item position.";
    let unrepresentable =
        "This move would change how the Todo file reads its lines, so nothing was moved.";
    // (file, moved line, displayed, to, refusal)
    let cases: &[(&str, u32, &[u32], usize, &str)] = &[
        (initial, 1, &[1, 4], 0, invalid),       // no move
        (initial, 1, &[1, 4], 2, invalid),       // beyond the displayed items
        (initial, 5, &[1, 4], 0, invalid),       // the moved item is not displayed
        (initial, 1, &[1, 2, 4], 2, invalid),    // a blank line is no position
        (initial, 1, &[1, 3, 4], 2, invalid),    // nor is a Skipped line
        (initial, 1, &[1, 4, 4], 1, invalid),    // each position once
        (initial, 2, &[1, 2, 4, 5], 0, invalid), // the moved line is not a Todo item
        // At the file's start a U+FEFF would read as its BOM, completing the open item.
        ("A\n\u{feff}x B\n", 2, &[1, 2], 0, unrepresentable),
        // A final line's literal CR would join the first position's LF as a CRLF ending.
        ("A\nB\r", 2, &[1, 2], 0, unrepresentable),
    ];
    for &(contents, line, displayed, to, refusal) in cases {
        let mut f = Fixture::new(contents);
        assert_eq!(
            f.reorder(line, displayed, to),
            Outcome::Invalid(refusal.into()),
            "{contents:?} {line} {displayed:?}"
        );
        assert_eq!(f.disk(), contents);
    }
    let invalid = || Outcome::Invalid(invalid.into());
    let mut f = Fixture::new(initial);
    let mut changed = f.target(1);
    changed.expected_raw = "Other".into();
    assert_eq!(f.run(changed, &[1, 4], 1), invalid());
    let mut stale = f.target(1);
    stale.revision += 1;
    assert_eq!(f.run(stale, &[1, 4], 1), Outcome::Stale);
    assert_eq!(f.disk(), initial);
}

#[test]
fn swapping_equal_lines_writes_nothing_and_keeps_the_previous_undo() {
    let mut f = Fixture::new("Same\nSame\nOther\n");
    assert_eq!(f.reorder(3, &[1, 2, 3], 0), Outcome::Applied);
    assert_eq!(f.reorder(2, &[1, 2, 3], 2), Outcome::Applied);
    assert_eq!(f.disk(), "Other\nSame\nSame\n");
    assert_eq!(f.undo(), Outcome::Applied);
    assert_eq!(f.disk(), "Same\nSame\nOther\n");
}
