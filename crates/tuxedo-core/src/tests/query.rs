//! The Query: parsing, errors, and filtering in file order.

use std::path::PathBuf;

use crate::query::CompletionView;
use crate::*;

fn parse(text: &str) -> TodoFile {
    let file = parse_todo_text(PathBuf::from("/tmp/todo.txt"), text);
    assert_eq!(file.skipped, vec![], "{text:?}");
    file
}

fn day(value: &str) -> TodoDate {
    TodoDate::parse(value).unwrap()
}

fn query(text: &str) -> Query {
    Query::parse(text).unwrap_or_else(|error| panic!("{text:?}: {error}"))
}

/// Physical lines of the matching items.
fn project(file: &TodoFile, query: &Query, today: &str) -> Vec<u32> {
    let indices = query.filter(file, day(today));
    indices.iter().map(|&i| file.items[i].line_number).collect()
}

#[test]
fn search_ands_literal_lowercase_terms_over_description_tokens_and_effective_metadata() {
    let file = parse(
        "(A) Release client [v2] +Work @Home due:2026-01-01 due:2026-10-14\n\
         x 2026-10-09 Client follow-up +Work @Home\n",
    );
    let search = |text: &str| project(&file, &query(text), "2026-10-14");
    assert_eq!(search("  CLIENT\t release  "), [1]);
    assert_eq!(search(r#""+work" "@HOME" "due:2026-10-14" [v2]"#), [1]);
    // A quoted phrase is one contiguous substring, which may cross joined fields.
    assert_eq!(search(r#""v2] +work""#), [1]);
    assert_eq!(
        search(r#""release [v2]" "client release""#),
        Vec::<u32>::new()
    );
    // Only the effective (last) metadata value is searched.
    assert_eq!(search(r#""due:2026-01-01""#), Vec::<u32>::new());
    assert_eq!(search("is:all client"), [1, 2]);
    assert_eq!(search("rel.*"), Vec::<u32>::new());
    assert_eq!(search(" \n\t "), [1], "the empty Query shows open items");
    // Terms split on Unicode whitespace, as a Todo item's tokens do.
    assert_eq!(search("\u{85}client\u{3000}release\u{85}"), [1]);
}

#[test]
fn every_condition_ands_including_several_projects_and_contexts() {
    let file = parse(
        "(A) Both +Work +Home @office @phone due:2026-10-14\n\
         (A) Work only +Work @office @phone\n\
         (B) Both lower +Work +home @office\n\
         x 2026-10-09 Completed both +Work +Home @office\n",
    );
    let run = |text: &str| project(&file, &query(text), "2026-10-14");
    assert_eq!(run("+Work"), [1, 2, 3]);
    assert_eq!(run("is:all +Work"), [1, 2, 3, 4]);
    // An item must carry every listed Project and Context, spelled exactly.
    assert_eq!(run("is:all +Work +Home"), [1, 4]);
    assert_eq!(run("is:all +Home +Work +Home @office"), [1, 4]);
    assert_eq!(run("+Work @office @phone"), [1, 2]);
    assert_eq!(run("+Work +Home @phone pri:A due:today both"), [1]);
    assert_eq!(run("is:open +Work +Home"), [1]);
    assert_eq!(run("is:done +Work +Home"), [4]);
    assert_eq!(run("+Work +Home +Away"), Vec::<u32>::new());
}

#[test]
fn due_conditions_match_open_items_only() {
    let file = parse(
        "Open due:2026-10-13\n\
         Open due:2026-10-14\n\
         Open due:2026-10-15\n\
         Open due:2026-02-30\n\
         Open\n\
         x Completed due:2026-10-13\n",
    );
    let due = |text: &str, today| project(&file, &query(text), today);
    assert_eq!(due("due:overdue", "2026-10-14"), [1]);
    assert_eq!(due("is:all due:overdue", "2026-10-14"), [1]);
    assert_eq!(due("due:today", "2026-10-14"), [2]);
    assert_eq!(due("due:today", "2026-10-15"), [3]);
    assert_eq!(due("due:upcoming", "2026-10-14"), [3]);
    assert_eq!(due("due:upcoming", "2026-10-15"), Vec::<u32>::new());
    // A malformed Due date matches no `due:` condition.
    assert_eq!(due("due:none", "2026-10-14"), [5]);
}

#[test]
fn queries_parse_case_insensitive_keys_exact_names_and_quoted_phrases() {
    let parsed = |text: &str| query(text);
    assert_eq!(parsed(""), Query::default());
    assert_eq!(parsed(" is:open\t"), Query::default());
    assert_eq!(
        parsed("DUE:Today pri:a IS:ALL"),
        Query {
            completion: CompletionView::All,
            priority: Some('A'),
            due: Some(DueCategory::Today),
            ..Query::default()
        }
    );
    // Projects and Contexts are sorted and distinct; sigils count only at the start of a word.
    assert_eq!(
        parsed(r#"+Z +A +A @x +a+b a+b + @ "hello world" "+Work" Café"#),
        Query {
            projects: vec!["A".into(), "Z".into(), "a+b".into()],
            contexts: vec!["x".into()],
            search: vec![
                "a+b".into(),
                "+".into(),
                "@".into(),
                "hello world".into(),
                "+Work".into(),
                "Café".into(),
            ],
            ..Query::default()
        }
    );
    // Escapes and quoted names.
    assert_eq!(
        parsed(r#""\"" "C:\\work" +"a\"b" @"x""#),
        Query {
            projects: vec!["a\"b".into()],
            contexts: vec!["x".into()],
            search: vec!["\"".into(), "C:\\work".into()],
            ..Query::default()
        }
    );
    // Words split on Unicode whitespace.
    assert_eq!(parsed("\u{85}one\u{85}two\u{3000}").search, ["one", "two"]);
}

#[test]
fn invalid_queries_report_the_offending_bytes_and_why() {
    use crate::query::parse::{QueryErrorKind::*, QueryKey};
    let cases = [
        ("pri:A pri:A", 6..11, Repeated(QueryKey::Priority)),
        ("is:open x IS:open", 10..17, Repeated(QueryKey::Completion)),
        ("é pri:", 3..7, UnknownValue(QueryKey::Priority, "".into())),
        (
            "pri:AB",
            0..6,
            UnknownValue(QueryKey::Priority, "AB".into()),
        ),
        (
            "due:today:",
            0..10,
            UnknownValue(QueryKey::Due, "today:".into()),
        ),
        (
            "is:completed",
            0..12,
            UnknownValue(QueryKey::Completion, "completed".into()),
        ),
        (
            "due:invalid",
            0..11,
            UnknownValue(QueryKey::Due, "invalid".into()),
        ),
        ("pri:A is:done", 6..13, DoneWithPriorityOrDue),
        ("is:done x due:today", 10..19, DoneWithPriorityOrDue),
        (r#"say "hi there"#, 4..13, UnterminatedQuote),
        (r#""abc\""#, 0..6, UnterminatedQuote),
        (r#""foo"bar baz"#, 5..8, TextAfterQuote),
        (r#""a\nb""#, 2..4, InvalidEscape),
        (r#"x """#, 2..4, EmptyPhrase),
        (r#"+"""#, 0..3, InvalidName('+')),
        (r#"@"x y""#, 0..6, InvalidName('@')),
    ];
    for (input, span, kind) in cases {
        assert_eq!(
            Query::parse(input),
            Err(QueryError { span, kind }),
            "{input:?}"
        );
    }
    let message = |input| Query::parse(input).unwrap_err().to_string();
    assert_eq!(
        message("is:done pri:A"),
        "is:done cannot filter by Due date or Priority."
    );
    assert_eq!(
        message("due:soon"),
        "Unknown Due date \u{201c}soon\u{201d}; use overdue, today, upcoming, or none."
    );
}
