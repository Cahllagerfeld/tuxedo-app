//! Change signals for the open Todo file. Watches its folder, because editors often save by
//! writing a new file and renaming it over the old one, and sends a signal for every event that
//! names the file. The signals only prompt an observation; the core decides what changed.

use std::path::{Path, PathBuf};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};

/// Watches one Todo file until dropped.
pub struct FileWatcher {
    _watcher: RecommendedWatcher,
}

impl FileWatcher {
    /// Starts watching `path` (an absolute, resolved path), sending `()` on `signals` for each
    /// event that touches it.
    pub fn new(path: &Path, signals: async_channel::Sender<()>) -> notify::Result<Self> {
        let target: PathBuf = path.to_path_buf();
        let folder = path.parent().unwrap_or(Path::new("/")).to_path_buf();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                let touches = match event {
                    // A rescan means events were lost.
                    Ok(event) => event.need_rescan() || event.paths.contains(&target),
                    // An error may hide a change; let the core look.
                    Err(_) => true,
                };
                if touches {
                    let _ = signals.try_send(());
                }
            })?;
        watcher.watch(&folder, RecursiveMode::NonRecursive)?;
        Ok(Self { _watcher: watcher })
    }
}
