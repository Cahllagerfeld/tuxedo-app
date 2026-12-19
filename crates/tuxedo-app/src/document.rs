//! The open Todo file's lifecycle: opening, closing on an unreadable file, rereads, watching for
//! External changes (debounced), the Recent files list, and the notice line's message. It owns
//! the session and runs every job through [`Jobs`]. No rendering.

use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::*;
use tuxedo_core::{CoreError, Observed, TodoSession, TodoWriteRequest};

use crate::jobs::{self, Accepted, Job, Jobs, Origin, WriteDone};
use crate::recent::RecentFiles;
use crate::watcher::FileWatcher;

/// How long a change signal waits for more before the file is observed, and how long a missing
/// file is given to reappear (some editors delete before saving).
const DEBOUNCE: Duration = Duration::from_millis(150);

/// Where the document keeps the Recent files list and whether it watches the open file.
pub struct Options {
    /// The Recent files list's file; `None` keeps the list in memory only.
    pub recent_store: Option<PathBuf>,
    pub watch_files: bool,
}

pub enum DocumentEvent {
    /// Another file (or the first one) is open.
    Opened(PathBuf),
    /// The session entered the empty state.
    Closed,
    /// The open file was reread because another program changed it (or a write found it
    /// changed): the window forgets its selection rather than guess where it went.
    Reloaded,
    /// The open file's contents or the notice changed.
    Changed,
    /// A write finished.
    Written(WriteDone),
}

pub struct Document {
    session: TodoSession,
    jobs: Jobs,
    options: Options,
    recent: RecentFiles,
    watcher: Option<(FileWatcher, Task<()>)>,
    /// Why no file is open, when one failed to open or became unreadable.
    empty_reason: Option<String>,
    notice: Option<String>,
    /// The notice reports a failed write; only a person's action replaces it, never a reload or
    /// a file switch.
    notice_kept: bool,
    /// Why the file a person asked to open could not be read; shown beside the notice, so a
    /// kept failure cannot hide which file is open.
    open_failure: Option<String>,
    /// The window is closing: no new writes.
    closing: bool,
    /// The Recent files list changed since its last save started.
    recent_dirty: bool,
    recent_saving: bool,
}

impl EventEmitter<DocumentEvent> for Document {}

impl Document {
    pub fn new(recent: RecentFiles, options: Options) -> Self {
        Self {
            session: TodoSession::new(),
            jobs: Jobs::default(),
            options,
            recent,
            watcher: None,
            empty_reason: None,
            notice: None,
            notice_kept: false,
            open_failure: None,
            closing: false,
            recent_dirty: false,
            recent_saving: false,
        }
    }

    pub fn session(&self) -> &TodoSession {
        &self.session
    }

    pub fn empty_reason(&self) -> Option<&str> {
        self.empty_reason.as_deref()
    }

    pub fn recent(&self) -> &RecentFiles {
        &self.recent
    }

    pub fn notice(&self) -> Option<&str> {
        self.notice.as_deref()
    }

    pub fn open_failure(&self) -> Option<&str> {
        self.open_failure.as_deref()
    }

    /// Replaces the notice on a person's action; `kept` for a failed write's message.
    pub fn set_notice(&mut self, notice: Option<String>, kept: bool, cx: &mut Context<Self>) {
        self.open_failure = None;
        self.notice_kept = kept && notice.is_some();
        self.notice = notice;
        cx.emit(DocumentEvent::Changed);
    }

    /// Sets the notice for something that happened by itself, unless a failure is showing.
    fn auto_notice(&mut self, notice: Option<String>) {
        if !self.notice_kept {
            self.notice = notice;
        }
    }

    /// Whether a file is being opened or reread.
    pub fn opening(&self) -> bool {
        self.jobs.opening()
    }

    pub fn open(&mut self, path: PathBuf, cx: &mut Context<Self>) {
        self.run(Job::Open(path), cx);
    }

    /// Queues an observation of the open file, unless one is already waiting.
    pub fn observe(&mut self, cx: &mut Context<Self>) {
        if !self.jobs.has_observe() {
            self.run(Job::Observe { confirming: None }, cx);
        }
    }

    /// Prepares a write against the session and queues it, or returns why it was refused. While
    /// a file is being opened or reread, or the window closes, writes are refused.
    pub fn command(
        &mut self,
        origin: Origin,
        cx: &mut Context<Self>,
        prepare: impl FnOnce(&TodoSession) -> Result<TodoWriteRequest, CoreError>,
    ) -> Result<(), String> {
        if self.closing {
            return Err("Closing…".into());
        }
        if self.jobs.opening() {
            return Err("Opening…".into());
        }
        let request = prepare(&self.session).map_err(|error| error.to_string())?;
        let at = jobs::at(&self.session).ok_or("No Todo file is open.")?;
        self.run(
            Job::Write {
                request,
                origin,
                at,
            },
            cx,
        );
        Ok(())
    }

    /// Stops (or resumes) accepting writes, while the window waits to close.
    pub fn set_closing(&mut self, closing: bool) {
        self.closing = closing;
    }

    /// Whether a submitted write or a Recent files save has not settled yet.
    pub fn busy(&self) -> bool {
        self.jobs.writing() || self.recent_dirty || self.recent_saving
    }

    pub fn clear_recent(&mut self, cx: &mut Context<Self>) {
        self.recent.clear();
        self.recent_changed(cx);
    }

    fn run(&mut self, job: Job, cx: &mut Context<Self>) {
        self.jobs.push(job);
        self.pump(cx);
    }

    fn pump(&mut self, cx: &mut Context<Self>) {
        let Some(work) = self.jobs.start_next(&self.session) else {
            return;
        };
        let task = cx.background_spawn(async move { work() });
        cx.spawn(async move |this, cx| {
            let outcome = task.await;
            this.update(cx, |this, cx| {
                let accepted = this.jobs.accept(&mut this.session, outcome);
                this.accepted(accepted, cx);
                this.pump(cx);
            })
            .ok();
        })
        .detach();
    }

    fn accepted(&mut self, accepted: Accepted, cx: &mut Context<Self>) {
        match accepted {
            Accepted::Opened { path, switched } => {
                self.empty_reason = None;
                self.open_failure = None;
                if switched {
                    self.auto_notice(None);
                    self.watch(path.clone(), cx);
                    self.recent.add(path.clone());
                    self.recent_changed(cx);
                    cx.emit(DocumentEvent::Opened(path));
                } else {
                    cx.emit(DocumentEvent::Reloaded);
                }
            }
            Accepted::OpenFailed { reason, closed } if closed => self.closed(reason, cx),
            Accepted::OpenFailed { reason, .. } => self.open_failure = Some(reason),
            Accepted::Observed(Observed::Stale) => {}
            Accepted::Observed(Observed::Unchanged) => {}
            Accepted::Observed(Observed::Changed) => {
                self.auto_notice(Some("File updated elsewhere.".into()));
                cx.emit(DocumentEvent::Reloaded);
            }
            Accepted::Observed(Observed::Missing) => {
                // Confirms this absence of this file only: the job is dropped when it starts if
                // the file, the revision or its presence moved on meanwhile.
                let confirming = jobs::at(&self.session).map(|at| (at, self.jobs.presence()));
                cx.spawn(async move |this, cx| {
                    cx.background_executor().timer(DEBOUNCE).await;
                    this.update(cx, |this, cx| this.run(Job::Observe { confirming }, cx))
                        .ok();
                })
                .detach();
            }
            Accepted::Observed(Observed::Unavailable { warning }) => self.closed(warning, cx),
            Accepted::Written(done) => cx.emit(DocumentEvent::Written(done)),
        }
        cx.emit(DocumentEvent::Changed);
    }

    /// The session is in the empty state because of `reason`.
    fn closed(&mut self, reason: String, cx: &mut Context<Self>) {
        self.watcher = None;
        self.auto_notice(None);
        self.empty_reason = Some(reason);
        cx.emit(DocumentEvent::Closed);
    }

    fn watch(&mut self, path: PathBuf, cx: &mut Context<Self>) {
        self.watcher = None;
        if !self.options.watch_files {
            return;
        }
        let (sender, signals) = async_channel::bounded(1);
        let watcher = match FileWatcher::new(&path, sender) {
            Ok(watcher) => watcher,
            Err(error) => {
                self.auto_notice(Some(format!("External changes will not show: {error}")));
                return;
            }
        };
        let task = cx.spawn(async move |this, cx| {
            while signals.recv().await.is_ok() {
                cx.background_executor().timer(DEBOUNCE).await;
                while signals.try_recv().is_ok() {}
                if this.update(cx, |this, cx| this.observe(cx)).is_err() {
                    break;
                }
            }
        });
        self.watcher = Some((watcher, task));
        // A change between the read and the watcher's start would otherwise go unseen. Always
        // queued: a waiting job may belong to the previous file.
        self.run(Job::Observe { confirming: None }, cx);
    }

    fn recent_changed(&mut self, cx: &mut Context<Self>) {
        cx.set_menus(crate::actions::menus(&self.recent));
        self.recent_dirty = self.options.recent_store.is_some();
        self.save_recent(cx);
    }

    /// Saves the latest Recent files list, one save at a time.
    fn save_recent(&mut self, cx: &mut Context<Self>) {
        let Some(store) = self.options.recent_store.clone() else {
            return;
        };
        if self.recent_saving || !self.recent_dirty {
            return;
        }
        (self.recent_dirty, self.recent_saving) = (false, true);
        let recent = self.recent.clone();
        // Losing the Recent files list is harmless.
        let save = cx.background_spawn(async move { recent.save(&store).ok() });
        cx.spawn(async move |this, cx| {
            save.await;
            this.update(cx, |this, cx| {
                this.recent_saving = false;
                this.save_recent(cx);
            })
            .ok();
        })
        .detach();
    }
}
