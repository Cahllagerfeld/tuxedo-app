//! Todo item deletion against real temporary files.

use std::fs;

use super::{applied, Fixture, Outcome};
use crate::*;

impl Fixture {
    fn delete(&mut self, target: TodoTarget) -> Outcome {
        let request = self.session.prepare_delete(target);
        self.finish(request)
    }
}

#[test]
fn deletion_removes_exactly_the_target_line_and_undo_restores_the_bytes() {
    for (initial, line, expected) in [
        (
            "First\n(A) Delete +Work\nx 2026-07-10 Finished\n",
            2,
            "First\nx 2026-07-10 Finished\n",
        ),
        // Blank and skipped lines, mixed endings and an unterminated final line stay; an
        // external edit to an untargeted line after the target was read is kept, and Undo
        // restores it too.
        (
            "  (A) Edited +Work  \r\nDelete me\r\n\n2026-13-01 Invalid\r\nHidden",
            2,
            "  (A) Edited +Work  \r\n\n2026-13-01 Invalid\r\nExternal edit",
        ),
        // The last item takes only its own ending, so the file can end up empty.
        ("x 2026-07-10 Finished", 1, ""),
        ("x 2026-07-10 Finished\r\n", 1, ""),
        // An unterminated final line leaves the previous line's ending.
        ("First\r\nLast", 2, "First\r\n"),
        // Lone carriage returns are line content; a leading BOM is the file's and always stays.
        ("Delete\rthis\nKeep\rthat", 1, "Keep\rthat"),
        ("\u{feff}First\r\nSecond\n", 2, "\u{feff}First\r\n"),
        ("\u{feff}First\r\nSecond\n", 1, "\u{feff}Second\n"),
        ("\u{feff}Only\r\n", 1, "\u{feff}"),
    ] {
        let mut f = Fixture::new(initial);
        let target = f.target(line);
        let before = initial.replace("Hidden", "External edit");
        fs::write(&f.todo, &before).unwrap();
        assert_eq!(f.delete(target), applied(), "{initial:?}");
        assert_eq!(f.disk(), expected, "{initial:?}");
        assert_eq!(f.session.file().unwrap().source, expected, "shown");
        assert_eq!(f.undo(), applied());
        assert_eq!(f.disk().as_bytes(), before.as_bytes(), "{initial:?}");
        assert!(!f.session.can_undo(), "one step, no redo");
    }
}

#[test]
fn a_changed_missing_or_shifted_target_refuses_and_shows_the_file() {
    for changed in ["First\nChanged\n", "First\n", "Inserted\nFirst\nSecond\n"] {
        let mut f = Fixture::new("First\nSecond\n");
        let target = f.target(2);
        fs::write(&f.todo, changed).unwrap();
        assert_eq!(
            f.delete(target),
            Outcome::Conflict("The Todo item changed on disk. Review its current contents.".into())
        );
        assert_eq!(f.disk(), changed, "nothing deleted");
        let raws: Vec<_> = f.items().iter().map(|i| i.raw.as_str()).collect();
        assert_eq!(raws, changed.lines().collect::<Vec<_>>());
    }
}

#[test]
fn invalid_or_stale_targets_write_nothing_and_keep_the_undo_step() {
    let mut f = Fixture::new("First\nSecond\n");
    assert_eq!(f.delete(f.target(1)), applied());
    let valid = f.target(1);
    let with = |change: &dyn Fn(&mut TodoTarget)| {
        let mut target = valid.clone();
        change(&mut target);
        target
    };
    for (target, outcome) in [
        (
            with(&|t| t.expected_raw = "2026-13-01 Invalid".into()),
            Outcome::Invalid("Invalid Todo item target.".into()),
        ),
        (
            with(&|t| t.expected_raw = "First\nSecond".into()),
            Outcome::Invalid("Invalid Todo item target.".into()),
        ),
        (with(&|t| t.revision += 1), Outcome::Stale),
    ] {
        assert_eq!(f.delete(target), outcome);
        assert_eq!(f.disk(), "Second\n");
        assert!(f.session.can_undo());
    }
    assert_eq!(f.undo(), applied());
    assert_eq!(f.disk(), "First\nSecond\n");
}
