//! Recent files: the Todo files opened most recently, newest first, kept as a JSON array of
//! paths in the OS app-data folder. It is the only data the app stores itself; a missing or
//! unreadable list starts empty.

use std::path::{Path, PathBuf};

/// How many Recent files File > Open Recent lists.
const CAPACITY: usize = 10;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RecentFiles {
    paths: Vec<PathBuf>,
}

impl RecentFiles {
    /// `Tuxedo/recent.json` in the OS app-data folder, when the OS has one.
    pub fn default_store() -> Option<PathBuf> {
        dirs::data_dir().map(|dir| dir.join("Tuxedo").join("recent.json"))
    }

    /// Reads the list from `store`. Anything unreadable gives an empty list.
    pub fn load(store: &Path) -> Self {
        let paths = std::fs::read(store)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Vec<PathBuf>>(&bytes).ok())
            .unwrap_or_default();
        let mut recent = Self::default();
        for path in paths.into_iter().rev() {
            recent.add(path);
        }
        recent
    }

    /// Writes the list to `store`, creating its folder. The list is written beside it and
    /// renamed over it, so a reader never sees half a list.
    pub fn save(&self, store: &Path) -> std::io::Result<()> {
        if let Some(dir) = store.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let json = serde_json::to_vec_pretty(&self.paths).map_err(std::io::Error::other)?;
        let temporary = store.with_extension("json.tmp");
        std::fs::write(&temporary, json)?;
        std::fs::rename(&temporary, store)
    }

    pub fn paths(&self) -> &[PathBuf] {
        &self.paths
    }

    /// Moves `path` to the front, dropping the oldest entries beyond the capacity.
    pub fn add(&mut self, path: PathBuf) {
        self.paths.retain(|p| *p != path);
        self.paths.insert(0, path);
        self.paths.truncate(CAPACITY);
    }

    pub fn clear(&mut self) {
        self.paths.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_ten_distinct_paths_across_a_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("Tuxedo").join("recent.json");
        let mut recent = RecentFiles::default();
        for n in 0..12 {
            recent.add(PathBuf::from(format!("/todo/{n}.txt")));
        }
        recent.add(PathBuf::from("/todo/5.txt"));
        recent.save(&store).unwrap();

        let loaded = RecentFiles::load(&store);
        assert_eq!(loaded, recent);
        assert_eq!(loaded.paths().len(), 10);
        assert_eq!(loaded.paths()[0], PathBuf::from("/todo/5.txt"));
        assert_eq!(loaded.paths()[1], PathBuf::from("/todo/11.txt"));
        assert_eq!(
            loaded
                .paths()
                .iter()
                .filter(|p| p.ends_with("5.txt"))
                .count(),
            1
        );
    }

    #[test]
    fn an_unreadable_or_missing_list_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("recent.json");
        assert!(RecentFiles::load(&store).paths().is_empty());
        std::fs::write(&store, b"{ not json").unwrap();
        assert!(RecentFiles::load(&store).paths().is_empty());
    }
}
