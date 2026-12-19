use std::path::{Path, PathBuf};

use crate::*;

fn parse(text: &str) -> TodoFile {
    parse_todo_text(PathBuf::from("/tmp/todo.txt"), text)
}

fn one(text: &str) -> TodoItem {
    let file = parse(text);
    assert_eq!(file.skipped, vec![], "{text:?}");
    assert_eq!(file.items.len(), 1, "{text:?}");
    file.items.into_iter().next().unwrap()
}

fn date(value: &str) -> Option<TodoDate> {
    Some(TodoDate::parse(value).unwrap())
}

#[test]
fn parses_canonical_todo_txt_examples() {
    let item = one("x 2011-03-02 2011-03-01 Review Tim's pull request +TodoTxtTouch @github");
    assert!(item.completed);
    assert_eq!(item.completion_date, date("2011-03-02"));
    assert_eq!(item.creation_date, date("2011-03-01"));
    assert_eq!(item.description, "Review Tim's pull request");
    assert_eq!(item.projects, ["TodoTxtTouch"]);
    assert_eq!(item.contexts, ["github"]);

    let item = one("(A) 2011-03-02 Call Mom");
    assert_eq!(
        (item.priority, item.creation_date),
        (Some('A'), date("2011-03-02"))
    );
    for (raw, description) in [
        (
            "Really gotta call Mom (A) @phone",
            "Really gotta call Mom (A)",
        ),
        ("(b) Get back to the boss", "(b) Get back to the boss"),
        ("(B)->Submit TPS report", "(B)->Submit TPS report"),
        ("  (A) Call Mom", "(A) Call Mom"),
        ("Learn how to add 2+2", "Learn how to add 2+2"),
    ] {
        let item = one(raw);
        assert_eq!(
            (item.priority, item.description.as_str()),
            (None, description),
            "{raw}"
        );
    }
    // Leading whitespace hides every prefix: the line is read as a plain description.
    let item = one("\tx 2011-03-03 Call Mom");
    assert!(!item.completed && item.completion_date.is_none());
}

#[test]
fn token_only_items_fall_back_to_their_text() {
    for (raw, description) in [
        ("+GarageSale", "+GarageSale"),
        ("due:2026-10-12", "due:2026-10-12"),
        ("(A) +GarageSale @phone", "+GarageSale @phone"),
        ("x 2026-10-11 +GarageSale", "+GarageSale"),
        ("2026-10-11", "2026-10-11"),
        ("x ", "x"),
    ] {
        let item = one(raw);
        assert_eq!(item.description, description, "{raw}");
        assert_eq!(item.edit.description, "", "{raw}");
    }
}

#[test]
fn metadata_keeps_duplicates_and_resolves_last_value() {
    let item = one("Pick +Home +Home @a owner:sam x:y:z due:soon empty: due:2026-02-28 + @");
    assert_eq!(item.projects, ["Home", "Home"]);
    assert_eq!(item.contexts, ["a"]);
    assert_eq!(
        item.metadata,
        [("owner", "sam"), ("due", "soon"), ("due", "2026-02-28")]
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
    );
    assert_eq!(
        item.edit.metadata,
        ["owner:sam", "due:soon", "due:2026-02-28"]
    );
    assert_eq!(item.edit.description, "Pick x:y:z empty: + @");
    assert_eq!(item.metadata_value("owner"), Some("sam"));
    assert_eq!(item.due_date(), date("2026-02-28"));
}

#[test]
fn due_date_requires_a_valid_effective_value() {
    let today = TodoDate::parse("2026-10-14").unwrap();
    let cases = [
        ("a due:2026-10-13", DueCategory::Overdue),
        ("a due:2026-10-14", DueCategory::Today),
        ("a due:2026-10-15", DueCategory::Upcoming),
        ("a", DueCategory::None),
        ("a due:2026-02-30", DueCategory::Invalid),
        ("a due:2026-10-15 due:soon", DueCategory::Invalid),
    ];
    for (raw, category) in cases {
        let item = one(raw);
        assert_eq!(item.due_category(today), category, "{raw}");
        assert_eq!(
            item.due_date().is_some(),
            category < DueCategory::None,
            "{raw}"
        );
    }
}

#[test]
fn validates_gregorian_dates_and_skips_impossible_prefix_dates() {
    for valid in ["0000-02-29", "0099-02-28", "2000-02-29", "9999-12-31"] {
        assert_eq!(one(&format!("{valid} Valid")).creation_date, date(valid));
    }
    let file = parse(
        "1900-02-29 Invalid\n(A) 2026-13-01 Impossible\nx 2026-01-01 2026-02-29 Impossible\n2026-00-01 x\n",
    );
    assert!(file.items.is_empty());
    let skipped: Vec<_> = file
        .skipped
        .iter()
        .map(|s| (s.line_number, s.reason.as_str()))
        .collect();
    assert_eq!(
        skipped,
        [1, 2, 3, 4].map(|n| (n, "date must use YYYY-MM-DD format"))
    );
    assert_eq!(
        file.summary(),
        TodoFileSummary {
            total: 0,
            open: 0,
            completed: 0,
            skipped: 4
        }
    );
    // Non-ASCII digits are not date-shaped, so the line is an ordinary description.
    assert_eq!(
        one("éab-12-34 Invalid date\n").description,
        "éab-12-34 Invalid date"
    );
    assert_eq!(one("２０２６-01-01 wide").creation_date, None);
}

#[test]
fn preserves_source_lines_endings_and_bom() {
    let text = "\u{feff}first\r\n\n  \r\nsecond\nthird\r";
    let file = parse(text);
    assert_eq!(file.source, text);
    assert!(file.has_bom() && !file.has_final_newline());
    let lines: Vec<_> = file
        .lines
        .iter()
        .map(|l| (l.text.as_str(), l.ending))
        .collect();
    assert_eq!(
        lines,
        [
            ("first", LineEnding::CrLf),
            ("", LineEnding::Lf),
            ("  ", LineEnding::CrLf),
            ("second", LineEnding::Lf),
            ("third\r", LineEnding::None),
        ]
    );
    // The leading BOM is the file's, not line 1's; blank lines keep their physical numbers.
    let items: Vec<_> = file
        .items
        .iter()
        .map(|i| (i.line_number, i.raw.as_str()))
        .collect();
    assert_eq!(items, [(1, "first"), (4, "second"), (5, "third\r")]);

    // A completed first item behind a BOM is completed; a BOM alone is an empty file; only one
    // leading U+FEFF is the BOM, and any other stays text.
    for (text, raws, completed) in [
        (
            "\u{feff}x 2026-01-01 Done\n",
            &["x 2026-01-01 Done"][..],
            &[true][..],
        ),
        ("\u{feff}", &[], &[]),
        ("\u{feff}\n", &[], &[]),
        ("\u{feff}\u{feff}Text", &["\u{feff}Text"], &[false]),
    ] {
        let file = parse(text);
        assert!(file.has_bom(), "{text:?}");
        let items: Vec<_> = file.items.iter().map(|i| i.raw.as_str()).collect();
        let done: Vec<_> = file.items.iter().map(|i| i.completed).collect();
        assert_eq!((&items[..], &done[..]), (raws, completed), "{text:?}");
    }

    let file = parse("a\r\n");
    assert!(file.has_final_newline());
    assert_eq!(file.items[0].raw, "a");
    assert_eq!(file.lines.len(), 1);
}

#[test]
fn example_todo_file_parses_without_skipped_lines() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/todo.txt");
    let file = read_todo_file(&path).unwrap();
    assert!(file.skipped.is_empty());
    let summary = file.summary();
    assert_eq!(summary.total, file.items.len());
    assert_eq!(summary.open + summary.completed, summary.total);
    assert!(summary.completed > 0 && summary.open > 0);
    let invalid = file
        .items
        .iter()
        .find(|i| i.raw.contains("due:2026-02-30"))
        .unwrap();
    assert_eq!(
        (invalid.metadata_value("due"), invalid.due_date()),
        (Some("2026-02-30"), None)
    );
    let repeated = file
        .items
        .iter()
        .find(|i| i.raw.contains("rec:1d rec:1y"))
        .unwrap();
    assert_eq!(repeated.metadata_value("rec"), Some("1y"));
}

#[test]
fn rejects_invalid_utf8_todo_files() {
    let dir = std::env::temp_dir().join(format!("tuxedo-core-utf8-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("todo.txt");
    std::fs::write(&path, b"ok\n\xff\n").unwrap();
    let result = read_todo_file(&path);
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(matches!(result, Err(CoreError::InvalidUtf8 { .. })));
}
