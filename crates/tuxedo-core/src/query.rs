//! The Query: one line of text that filters the open file's Todo items, in file order.
//!
//! [`Query::parse`] (in `query::parse`) turns the text into conditions; [`Query::filter`] returns
//! the indices into `TodoFile::items` of the items matching all of them.

pub(crate) mod parse;

use crate::date::TodoDate;
use crate::todo::{DueCategory, TodoFile, TodoItem};

pub use parse::QueryError;

/// Which completion states a Query shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum CompletionView {
    #[default]
    Open,
    Done,
    All,
}

impl CompletionView {
    fn includes(self, item: &TodoItem) -> bool {
        match self {
            Self::All => true,
            Self::Open => !item.completed,
            Self::Done => item.completed,
        }
    }
}

/// A parsed Query. The default (the empty Query) shows open Todo items.
///
/// Every condition ANDs: an item must carry all listed Projects and Contexts and contain every
/// search word. A Due condition only ever matches open Todo items.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Query {
    pub(crate) completion: CompletionView,
    /// Search words in query order, each matched case-insensitively as a literal substring.
    /// A quoted phrase is one word and may contain whitespace.
    pub(crate) search: Vec<String>,
    /// Exact Project names without `+`, sorted by code point and distinct.
    pub(crate) projects: Vec<String>,
    /// Exact Context names without `@`, sorted by code point and distinct.
    pub(crate) contexts: Vec<String>,
    pub(crate) priority: Option<char>,
    pub(crate) due: Option<DueCategory>,
}

impl Query {
    /// The indices into `file.items` of the matching Todo items, in file order.
    pub fn filter(&self, file: &TodoFile, today: TodoDate) -> Vec<usize> {
        let terms = self.search_terms();
        file.items
            .iter()
            .enumerate()
            .filter(|(_, item)| self.matches_terms(item, &terms, today))
            .map(|(index, _)| index)
            .collect()
    }

    fn search_terms(&self) -> Vec<String> {
        self.search.iter().map(|word| word.to_lowercase()).collect()
    }

    fn matches_terms(&self, item: &TodoItem, terms: &[String], today: TodoDate) -> bool {
        if let Some(due) = self.due {
            if item.completed || item.due_category(today) != due {
                return false;
            }
        }
        if !self.completion.includes(item) {
            return false;
        }
        if !self.projects.iter().all(|p| item.projects.contains(p))
            || !self.contexts.iter().all(|c| item.contexts.contains(c))
        {
            return false;
        }
        if self.priority.is_some_and(|p| item.priority != Some(p)) {
            return false;
        }
        terms.is_empty() || {
            let text = search_text(item);
            terms.iter().all(|term| text.contains(term.as_str()))
        }
    }
}

/// The lowercase text search looks in: the description, `+projects`, `@contexts`, and each
/// effective (last-wins) `key:value` metadata pair.
fn search_text(item: &TodoItem) -> String {
    let mut parts = vec![item.description.clone()];
    parts.extend(item.projects.iter().map(|p| format!("+{p}")));
    parts.extend(item.contexts.iter().map(|c| format!("@{c}")));
    let mut seen = Vec::new();
    for (key, _) in &item.metadata {
        if !seen.contains(&key) {
            seen.push(key);
            let value = item.metadata_value(key).unwrap_or_default();
            parts.push(format!("{key}:{value}"));
        }
    }
    parts.join(" ").to_lowercase()
}
