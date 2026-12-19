//! Todo-item creation and editing as typed todo.txt lines: validation tables, and creation,
//! editing and Undo against real files.

use std::fs;
use std::path::PathBuf;

use super::{date, Fixture, Outcome};
use crate::*;

fn item(raw: &str) -> TodoItem {
    parse_todo_text(PathBuf::new(), raw).items.remove(0)
}

#[test]
fn a_new_line_gets_a_creation_date_and_is_otherwise_kept_as_typed() {
    let today = date("2026-11-07");
    let cases: [(&str, Result<&str, &str>); 15] = [
        (
            "Buy milk +Home @store due:2026-11-10",
            Ok("2026-11-07 Buy milk +Home @store due:2026-11-10"),
        ),
        ("(A) Call Mom", Ok("(A) 2026-11-07 Call Mom")),
        (
            "x 2026-11-01 Done +Work",
            Ok("x 2026-11-01 2026-11-07 Done +Work"),
        ),
        // Typed bytes stay, trailing ones and an explicit Creation date included.
        (
            "(A) 2026-10-01 Call  Mom  ",
            Ok("(A) 2026-10-01 Call  Mom  "),
        ),
        // Incomplete prefixes stay prefixes, never text.
        (
            "(A) ",
            Err("Add a description besides Projects, Contexts, and metadata."),
        ),
        (
            "x ",
            Err("Add a description besides Projects, Contexts, and metadata."),
        ),
        (
            "Plan \t the   release",
            Ok("2026-11-07 Plan \t the   release"),
        ),
        // A tab after a marker is not the marker's space: these are descriptions.
        ("(A)\tCall Mom", Ok("2026-11-07 (A)\tCall Mom")),
        ("x\t2026-11-01 Done", Ok("2026-11-07 x\t2026-11-01 Done")),
        (
            "(a) lowercase is text",
            Ok("2026-11-07 (a) lowercase is text"),
        ),
        ("   ", Err("Type a Todo item.")),
        (
            "+Home @store due:2026-11-10",
            Err("Add a description besides Projects, Contexts, and metadata."),
        ),
        (
            "2026-02-30 Bad date",
            Err("Use a valid date in YYYY-MM-DD format."),
        ),
        (
            "x Done without a date",
            Err("A completed Todo item keeps its Completion date: x YYYY-MM-DD."),
        ),
        ("Two\nlines", Err("A Todo item is one line.")),
    ];
    for (typed, expected) in cases {
        let line = TodoLine::new_item(typed, today);
        assert_eq!(
            line.as_ref().map(TodoLine::raw),
            expected.as_ref().map(|s| *s),
            "{typed:?}"
        );
    }
}

#[test]
fn an_edited_line_keeps_the_completion_date_rule() {
    let recorded = item("x 2026-10-09 Old");
    let legacy = item("x Old");
    let open = item("Old");
    let required = Err("A completed Todo item keeps its Completion date: x YYYY-MM-DD.");
    let edit = |typed: &str, original: &TodoItem| {
        TodoLine::edit_of(typed, original).map(|line| line.raw().to_owned())
    };
    assert_eq!(edit("x Old", &recorded), required.map(str::to_owned));
    assert_eq!(edit("x Newer", &open), required.map(str::to_owned));
    assert_eq!(
        edit("x Legacy  kept", &legacy),
        Ok("x Legacy  kept".to_owned())
    );
    assert_eq!(
        edit("Old", &recorded),
        Ok("Old".to_owned()),
        "reopening drops it"
    );
    // No Creation date is added to an edit; typed bytes stay.
    assert_eq!(edit("Old  ", &open), Ok("Old  ".to_owned()));
    let spaced = item("Keep two spaces  ");
    assert_eq!(edit(&spaced.raw, &spaced), Ok(spaced.raw.clone()));
}

const TODAY: &str = "2028-01-31";

impl Fixture {
    fn create(&mut self, typed: &str) -> Outcome {
        let line = TodoLine::new_item(typed, date(TODAY)).unwrap();
        let request = self.session.prepare_create(line);
        self.finish(request)
    }

    fn edit(&mut self, line: u32, typed: &str) -> Outcome {
        let target = self.target(line);
        let item = self.items().iter().find(|i| i.line_number == line);
        let item = item.unwrap().clone();
        self.edit_target(target, &item, typed)
    }

    fn edit_target(&mut self, target: TodoTarget, original: &TodoItem, typed: &str) -> Outcome {
        let line = match TodoLine::edit_of(typed, original) {
            Ok(line) => line,
            Err(message) => return Outcome::Invalid(message.to_owned()),
        };
        let request = self.session.prepare_edit(target, line, date(TODAY));
        self.finish(request)
    }
}

#[test]
fn creation_appends_with_the_file_line_ending_and_undoes_exact_bytes() {
    for (initial, expected) in [
        ("", "2028-01-31 line"),
        // A file holding only its BOM keeps it first.
        ("\u{feff}", "\u{feff}2028-01-31 line"),
        ("Existing", "Existing\n2028-01-31 line"),
        ("Existing\r\n", "Existing\r\n2028-01-31 line\r\n"),
        ("Existing\r\nLast", "Existing\r\nLast\r\n2028-01-31 line"),
        (
            "x 2026-10-08 Done\r\n\nKeep",
            "x 2026-10-08 Done\r\n\nKeep\r\n2028-01-31 line",
        ),
    ] {
        let mut fixture = Fixture::new(initial);
        assert_eq!(fixture.create("line"), Outcome::Applied(None));
        assert_eq!(fixture.disk(), expected);
        assert!(fixture.session.can_undo());
        assert_eq!(fixture.undo(), Outcome::Applied(None));
        assert_eq!(fixture.disk(), initial);
    }
}

#[test]
fn creation_refuses_an_externally_changed_file_and_a_stale_result() {
    let mut fixture = Fixture::new("Original\n");
    fs::write(&fixture.todo, "Changed externally\r\n").unwrap();
    assert_eq!(
        fixture.create("New"),
        Outcome::Conflict("The Todo file changed on disk. Review its current contents.".into())
    );
    assert_eq!(fixture.disk(), "Changed externally\r\n");
    let shown = &fixture.session.file().unwrap().items[0];
    assert_eq!(shown.description, "Changed externally");

    // A result prepared before the session moved is refused at acceptance.
    let line = TodoLine::new_item("New", date(TODAY)).unwrap();
    let result = fixture
        .session
        .prepare_create(line)
        .unwrap()
        .execute()
        .unwrap();
    let file = fixture.session.prepare_reread().unwrap().execute().unwrap();
    fixture.session.accept_open(file);
    assert!(matches!(
        fixture.session.accept_write(result),
        Err(CoreError::StaleWrite { .. })
    ));
}

const EDIT_FILE: &str =
    "Keep\r\nx 2026-10-09 2026-10-01 Old +Work custom:first custom:last\r\nLast";

#[test]
fn editing_replaces_only_the_target_line_keeping_position_and_ending() {
    let mut fixture = Fixture::new(EDIT_FILE);
    // External changes to other lines survive; only the target must still match.
    let target = fixture.target(2);
    let item = fixture.session.file().unwrap().items[1].clone();
    fs::write(
        &fixture.todo,
        format!("Changed elsewhere\n{}\r\n\nLast", item.raw),
    )
    .unwrap();
    let typed = "x 2026-10-09 2026-10-01 Updated +Home @desk custom:first custom:last";
    assert_eq!(
        fixture.edit_target(target, &item, typed),
        Outcome::Applied(None)
    );
    assert_eq!(
        fixture.disk(),
        format!("Changed elsewhere\n{typed}\r\n\nLast")
    );
    assert!(fixture.session.can_undo());
    assert_eq!(fixture.undo(), Outcome::Applied(None));
    assert_eq!(
        fixture.disk(),
        format!("Changed elsewhere\n{}\r\n\nLast", item.raw)
    );
}

#[test]
fn editing_refuses_a_changed_target() {
    let mut fixture = Fixture::new(EDIT_FILE);
    let item = fixture.session.file().unwrap().items[1].clone();
    let target = fixture.target(2);
    fs::write(&fixture.todo, "Keep\r\nChanged externally\r\nLast").unwrap();
    assert_eq!(
        fixture.edit_target(target, &item, "Updated"),
        Outcome::Conflict("The Todo item changed on disk. Review its current contents.".into())
    );
    assert_eq!(fixture.disk(), "Keep\r\nChanged externally\r\nLast");
}

#[test]
fn editing_keeps_legacy_completed_forms_and_the_generation_marker() {
    for (initial, typed, expected) in [
        ("x +Work custom:first", "x Legacy", "x Legacy"),
        (
            "x 2026-10-09 (A) Old pri:B",
            "x 2026-10-09 (A) Updated pri:B",
            "x 2026-10-09 (A) Updated pri:B",
        ),
        // The app-owned marker survives a typed line that dropped it.
        (
            "Clean rec:1d tuxedo-generated:1",
            "Changed rec:2w",
            "Changed rec:2w tuxedo-generated:1",
        ),
        // Only the file's first U+FEFF is its BOM: the line's own one keeps this item open, so
        // saving it unchanged generates no successor.
        (
            "\u{feff}\u{feff}x 2026-01-01 Chore rec:1d",
            "\u{feff}x 2026-01-01 Chore rec:1d",
            "\u{feff}\u{feff}x 2026-01-01 Chore rec:1d",
        ),
    ] {
        let mut fixture = Fixture::new(initial);
        assert_eq!(fixture.edit(1, typed), Outcome::Applied(None), "{initial}");
        assert_eq!(fixture.disk(), expected);
    }
}

#[test]
fn completing_by_edit_generates_the_recurring_successor_with_the_saved_priority() {
    let mut fixture = Fixture::new("(A) Clean rec:2w\r\nLast");
    let outcome = fixture.edit(1, "x 2024-02-29 New chore rec:1y custom:yes pri:B");
    assert_eq!(
        outcome,
        Outcome::Applied(Some("Next occurrence due 2025-02-28.".into()))
    );
    assert_eq!(
        fixture.disk(),
        "x 2024-02-29 New chore rec:1y custom:yes pri:B tuxedo-generated:1\r\n\
         (B) 2028-01-31 New chore rec:1y custom:yes due:2025-02-28\r\nLast"
    );
    assert_eq!(fixture.undo(), Outcome::Applied(None));
    assert_eq!(fixture.disk(), "(A) Clean rec:2w\r\nLast");
}

#[test]
fn an_unchanged_edit_writes_nothing_and_keeps_the_previous_undo() {
    let mut fixture = Fixture::new("First\nSecond\n");
    assert_eq!(fixture.create("Third"), Outcome::Applied(None));
    let revision = fixture.session.revision();
    assert_eq!(fixture.edit(1, "First"), Outcome::Applied(None));
    assert_eq!(fixture.session.revision(), revision);
    assert!(fixture.session.can_undo());
    assert_eq!(fixture.undo(), Outcome::Applied(None));
    assert_eq!(fixture.disk(), "First\nSecond\n");
}
