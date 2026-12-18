//! Todo item deletion against real temporary files, porting the focused parity cases of
//! `apps/desktop/electron/session-tests/{deletion,bulk-deletion}.spec.ts`.

use std::fs;
use std::path::PathBuf;

use super::{workspace_json, ID_A, ID_B};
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
    Invalid,
    Stale,
}

impl Fixture {
    fn new(contents: &str) -> Self {
        let dir = super::temp_dir();
        let (todo, other) = (dir.path().join("a.txt"), dir.path().join("b.txt"));
        fs::write(&todo, contents).unwrap();
        fs::write(&other, "Task B\n").unwrap();
        let json = format!(
            r#"{{"version":1,"active_workspace_id":"{ID_A}","workspaces":[{},{}]}}"#,
            workspace_json(ID_A, "A", todo.to_str().unwrap()),
            workspace_json(ID_B, "B", other.to_str().unwrap()),
        );
        let catalogue = dir.path().join("workspaces.json");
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

    fn raws(&self) -> Vec<String> {
        let file = &self.session.selected().unwrap().file;
        file.items.iter().map(|item| item.raw.clone()).collect()
    }

    /// Targets for the displayed items on physical `lines`, in the given order.
    fn targets(&self, lines: &[u32]) -> Vec<TodoTarget> {
        let items = &self.session.selected().unwrap().file.items;
        lines
            .iter()
            .map(|&line| TodoTarget {
                workspace_id: ID_A.to_owned(),
                revision: self.session.revision(),
                line_number: line,
                expected_raw: items
                    .iter()
                    .find(|i| i.line_number == line)
                    .unwrap()
                    .raw
                    .clone(),
            })
            .collect()
    }

    fn delete(&mut self, targets: &[TodoTarget]) -> Outcome {
        let request = self.session.prepare_delete(&self.catalogue, targets);
        self.finish(request)
    }

    fn undo(&mut self) -> Outcome {
        let request = self.session.prepare_undo(&self.catalogue);
        self.finish(request)
    }

    /// Executes on another thread (proving the request is `Send`) and accepts the result.
    fn finish(&mut self, request: Result<TodoWriteRequest, CoreError>) -> Outcome {
        let result = request.and_then(|r| std::thread::spawn(move || r.execute()).join().unwrap());
        match result {
            Ok(result) => {
                let notice = result.notice.clone();
                match self.session.accept_todo_write(result).unwrap() {
                    TodoWriteStatus::Applied => Outcome::Applied,
                    TodoWriteStatus::Conflict => Outcome::Conflict(notice.unwrap()),
                }
            }
            Err(CoreError::InvalidCommand { .. }) => Outcome::Invalid,
            Err(CoreError::StaleCommand) => Outcome::Stale,
            Err(error) => panic!("unexpected error: {error}"),
        }
    }
}

#[test]
fn deletion_removes_exactly_the_target_lines_and_one_undo_restores_the_bytes() {
    for (initial, lines, expected) in [
        (
            "First\n(A) Delete +Work\nx 2026-07-10 Finished\n",
            &[2][..],
            "First\nx 2026-07-10 Finished\n",
        ),
        // Blank and Skipped lines, mixed endings and an unterminated final line stay.
        (
            "  (A) Edited +Work  \r\nDelete me\r\n\n2026-13-01 Invalid\r\nx 2026-07-10 Last",
            &[2],
            "  (A) Edited +Work  \r\n\n2026-13-01 Invalid\r\nx 2026-07-10 Last",
        ),
        // The last item takes only its own ending, so the file can end up empty.
        ("x 2026-07-10 Finished", &[1], ""),
        ("x 2026-07-10 Finished\r\n", &[1], ""),
        // As in TS, an unterminated final line leaves the previous line's ending.
        ("First\r\nLast", &[2], "First\r\n"),
        // A set, deliberately unsorted, in one write; an external edit to the untargeted
        // `Hidden` line after the targets were read is kept, and Undo restores it too.
        (
            "(A) First +Work\r\n\n2026-13-01 Invalid\nHidden\r\nx 2026-01-02 Done\nLast",
            &[6, 1, 5],
            "\n2026-13-01 Invalid\nExternal edit\r\n",
        ),
        // Lone carriage returns are line content; a leading BOM is the file's and always stays.
        ("Delete\rthis\nKeep\rthat", &[1], "Keep\rthat"),
        ("\u{feff}First\r\nSecond\n", &[2], "\u{feff}First\r\n"),
        ("\u{feff}First\r\nSecond\n", &[1], "\u{feff}Second\n"),
        ("\u{feff}Only\r\n", &[1], "\u{feff}"),
        // A U+FEFF that starts a later line (files joined with `cat`) is that line's text.
        ("Keep\n\u{feff}2026-13-01 Text", &[2], "Keep\n"),
    ] {
        let mut f = Fixture::new(initial);
        let targets = f.targets(lines);
        let before = initial.replace("Hidden", "External edit");
        fs::write(&f.todo, &before).unwrap();
        assert_eq!(f.delete(&targets), Outcome::Applied, "{initial:?}");
        assert_eq!(f.disk(), expected, "{initial:?}");
        assert_eq!(f.session.selected().unwrap().file.source, expected, "shown");
        assert_eq!(f.session.undo_label(), Some("Undo deletion"));
        assert_eq!(f.undo(), Outcome::Applied);
        assert_eq!(f.disk().as_bytes(), before.as_bytes(), "{initial:?}");
        assert!(!f.session.can_undo(), "one step for the whole set");
    }
}

#[test]
fn a_changed_missing_or_shifted_target_refuses_the_whole_set_and_shows_the_file() {
    for (single, changed) in [
        (true, "First\nChanged\n"),
        (true, "First\n"),
        (false, "First\nChanged\n"),
        (false, "Inserted\nFirst\nSecond\n"),
    ] {
        let mut f = Fixture::new("First\nSecond\n");
        let targets = f.targets(if single { &[2] } else { &[1, 2] });
        fs::write(&f.todo, changed).unwrap();
        let notice = if single {
            "The Todo item changed on disk. Review its current contents."
        } else {
            "The Todo file changed on disk. Review its current contents."
        };
        assert_eq!(f.delete(&targets), Outcome::Conflict(notice.to_owned()));
        assert_eq!(f.disk(), changed, "nothing deleted");
        assert_eq!(f.raws(), changed.lines().collect::<Vec<_>>());
    }
}

#[test]
fn invalid_or_stale_sets_write_nothing_and_keep_the_undo_step() {
    let mut f = Fixture::new("First\nSecond\n");
    let first = f.targets(&[1]);
    assert_eq!(f.delete(&first), Outcome::Applied);
    let valid = f.targets(&[1]).remove(0);
    let with = |change: &dyn Fn(&mut TodoTarget)| {
        let mut target = valid.clone();
        change(&mut target);
        target
    };
    for (targets, outcome) in [
        (vec![], Outcome::Invalid),
        (vec![valid.clone(), valid.clone()], Outcome::Invalid),
        (
            vec![with(&|t| t.expected_raw = "2026-13-01 Invalid".into())],
            Outcome::Invalid,
        ),
        (
            vec![with(&|t| t.expected_raw = "First\nSecond".into())],
            Outcome::Invalid,
        ),
        (vec![with(&|t| t.revision += 1)], Outcome::Stale),
        (
            vec![with(&|t| t.workspace_id = ID_B.into())],
            Outcome::Stale,
        ),
        (
            vec![valid.clone(), with(&|t| t.revision += 1)],
            Outcome::Stale,
        ),
    ] {
        assert_eq!(f.delete(&targets), outcome, "{targets:?}");
        assert_eq!(f.disk(), "Second\n");
        assert_eq!(f.session.undo_label(), Some("Undo deletion"));
    }
    assert_eq!(f.undo(), Outcome::Applied);
    assert_eq!(f.disk(), "First\nSecond\n");
}
