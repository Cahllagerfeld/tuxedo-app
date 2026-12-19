//! How a Todo item reads as a row: its description words with Projects and Contexts inline, and
//! its Due date relative to today. Metadata, Creation and Completion dates stay hidden.

use jiff::civil::Date;
use tuxedo_core::{TodoDate, TodoItem};

/// One visible word of a row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Word<'a> {
    Text(&'a str),
    /// A `+Project` or `@Context`, shown subdued.
    Tag(&'a str),
}

/// The words after the line's prefix (`x`, Completion date, Priority, Creation date), without
/// `key:value` Metadata, as the core parses them.
pub fn words(item: &TodoItem) -> Vec<Word<'_>> {
    let prefix = [
        item.completed,
        item.completion_date.is_some(),
        item.priority.is_some(),
        item.creation_date.is_some(),
    ];
    item.raw
        .split_whitespace()
        .skip(prefix.iter().filter(|present| **present).count())
        .filter_map(|token| {
            if (token.starts_with('+') || token.starts_with('@')) && token.len() > 1 {
                Some(Word::Tag(token))
            } else if is_metadata(token) {
                None
            } else {
                Some(Word::Text(token))
            }
        })
        .collect()
}

fn is_metadata(token: &str) -> bool {
    token
        .split_once(':')
        .is_some_and(|(key, value)| !key.is_empty() && !value.is_empty() && !value.contains(':'))
}

/// The local date today.
pub fn today() -> TodoDate {
    let date = jiff::ZonedDateTime::now().date();
    TodoDate::parse(&date.to_string()).expect("jiff formats civil dates as YYYY-MM-DD")
}

/// The Due date relative to `today` ("today", "in 3 days", "2 days overdue"), and whether it is
/// overdue. `None` without a valid Due date.
pub fn relative_due(item: &TodoItem, today: TodoDate) -> Option<(String, bool)> {
    let due: Date = item.due_date()?.as_str().parse().ok()?;
    let today: Date = today.as_str().parse().ok()?;
    let days = (due - today).get_days();
    let text = match days {
        0 => "today".to_owned(),
        1 => "tomorrow".to_owned(),
        -1 => "1 day overdue".to_owned(),
        d if d > 1 => format!("in {d} days"),
        d => format!("{} days overdue", -d),
    };
    Some((text, days < 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_row_hides_the_prefix_and_metadata_but_keeps_tags_inline() {
        let file = "x 2026-12-01 (B) 2026-11-30 Call +Mom @phone due:2026-12-02 about pri:A\n";
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        std::fs::write(&path, file).unwrap();
        let session = tuxedo_core::TodoSession::new();
        let todo = session.prepare_open(&path).execute().unwrap();
        assert_eq!(
            words(&todo.items[0]),
            [
                Word::Text("Call"),
                Word::Tag("+Mom"),
                Word::Tag("@phone"),
                Word::Text("about")
            ]
        );
    }
}
