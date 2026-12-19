//! Views: the presets the sidebar offers (Inbox, Today, Upcoming, Completed, one per Project
//! and Context) and their counts. Pure logic; the Query typed in the search field narrows a view
//! further.

use std::collections::BTreeMap;

use tuxedo_core::{DueCategory, TodoDate, TodoFile, TodoItem};

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum View {
    /// Every Todo item; Completed ones sit in the collapsible section.
    #[default]
    Inbox,
    /// Open items due today or overdue.
    Today,
    /// Open items due after today.
    Upcoming,
    /// Completed items only, shown directly.
    Completed,
    /// Items carrying this Project (name without `+`).
    Project(String),
    /// Items carrying this Context (name without `@`).
    Context(String),
}

impl View {
    pub fn title(&self) -> String {
        match self {
            Self::Inbox => "Inbox".into(),
            Self::Today => "Today".into(),
            Self::Upcoming => "Upcoming".into(),
            Self::Completed => "Completed".into(),
            Self::Project(name) | Self::Context(name) => name.clone(),
        }
    }

    /// Whether `item` belongs to the view. Inbox, Project and Context views hold Completed
    /// items too (for the Completed section).
    pub fn includes(&self, item: &TodoItem, today: TodoDate) -> bool {
        match self {
            Self::Inbox => true,
            Self::Today => {
                !item.completed
                    && matches!(
                        item.due_category(today),
                        DueCategory::Overdue | DueCategory::Today
                    )
            }
            Self::Upcoming => !item.completed && item.due_category(today) == DueCategory::Upcoming,
            Self::Completed => item.completed,
            Self::Project(name) => item.projects.contains(name),
            Self::Context(name) => item.contexts.contains(name),
        }
    }
}

/// What the sidebar counts: open items per view (Completed counts completed ones), and the
/// Projects and Contexts with open items, sorted. Names that do not start with a letter or digit
/// (a stray `+,`) are not listed; the file keeps them untouched.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub inbox: usize,
    pub today: usize,
    pub upcoming: usize,
    pub completed: usize,
    pub projects: Vec<(String, usize)>,
    pub contexts: Vec<(String, usize)>,
}

impl Counts {
    pub fn of(file: &TodoFile, today: TodoDate) -> Self {
        let mut counts = Self::default();
        let mut projects = BTreeMap::<&str, usize>::new();
        let mut contexts = BTreeMap::<&str, usize>::new();
        for item in &file.items {
            let open = usize::from(!item.completed);
            counts.inbox += open;
            counts.today += usize::from(View::Today.includes(item, today));
            counts.upcoming += usize::from(View::Upcoming.includes(item, today));
            counts.completed += usize::from(item.completed);
            for project in dedup(&item.projects) {
                *projects.entry(project).or_default() += open;
            }
            for context in dedup(&item.contexts) {
                *contexts.entry(context).or_default() += open;
            }
        }
        let owned = |map: BTreeMap<&str, usize>| {
            map.into_iter()
                .filter(|(name, count)| *count > 0 && starts_alphanumeric(name))
                .map(|(name, count)| (name.to_owned(), count))
                .collect()
        };
        counts.projects = owned(projects);
        counts.contexts = owned(contexts);
        counts
    }

    /// The count shown next to `view`.
    pub fn get(&self, view: &View) -> usize {
        let named = |list: &[(String, usize)], name: &str| {
            list.iter()
                .find(|(n, _)| n == name)
                .map_or(0, |(_, count)| *count)
        };
        match view {
            View::Inbox => self.inbox,
            View::Today => self.today,
            View::Upcoming => self.upcoming,
            View::Completed => self.completed,
            View::Project(name) => named(&self.projects, name),
            View::Context(name) => named(&self.contexts, name),
        }
    }
}

fn starts_alphanumeric(name: &str) -> bool {
    name.chars().next().is_some_and(char::is_alphanumeric)
}

/// A line may name a Project twice; it counts once.
fn dedup(names: &[String]) -> Vec<&str> {
    let mut seen: Vec<&str> = Vec::new();
    for name in names {
        if !seen.contains(&name.as_str()) {
            seen.push(name);
        }
    }
    seen
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sidebar_lists_named_projects_and_contexts_with_open_items() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("todo.txt");
        std::fs::write(
            &path,
            "a +Home +, @phone\nx b +Done @, @desk\nc +Home @2nd\n",
        )
        .unwrap();
        let file = tuxedo_core::TodoSession::new()
            .prepare_open(&path)
            .execute()
            .unwrap();
        let counts = Counts::of(&file, TodoDate::parse("2026-12-19").unwrap());
        assert_eq!(counts.projects, [("Home".to_owned(), 2)]);
        assert_eq!(
            counts.contexts,
            [("2nd".to_owned(), 1), ("phone".to_owned(), 1)]
        );
    }
}
