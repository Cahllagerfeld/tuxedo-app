//! The Tuxedo window: one Todo file as a filtered list with the Query and Quick add fields
//! above it, and the jobs that read and write the file.
//!
//! Every read and write is a job. Jobs run strictly one at a time, in order: each is prepared
//! on the UI thread when it starts, executed in the background, and its result accepted on the
//! UI thread before the next one starts.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::time::Duration;

use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::Theme;
use gpui_kit::*;
use tuxedo_core::{
    CoreError, ObserveResult, Observed, Query, TodoDate, TodoFile, TodoLine, TodoSession,
    TodoWriteRequest, TodoWriteResult, TodoWriteStatus,
};

use crate::recent::RecentFiles;
use crate::row;
use crate::watcher::FileWatcher;

mod view;

actions!(
    tuxedo,
    [
        Open,
        ClearRecent,
        About,
        Quit,
        UndoChange,
        QuickAdd,
        FocusQuery,
        SelectPrevious,
        SelectNext,
        EditItem,
        ToggleComplete,
        DeleteItem,
    ]
);

/// Opens one of the Recent files.
#[derive(Clone, PartialEq, Debug, Action)]
#[action(namespace = tuxedo, no_json)]
pub struct OpenRecent {
    pub path: PathBuf,
}

/// The key context of the list while no row is being edited, for the list-only shortcuts.
pub const LIST_CONTEXT: &str = "TodoList";

/// How long a change signal waits for more before the file is observed.
const DEBOUNCE: Duration = Duration::from_millis(150);

/// Where the window keeps what it stores and whether it watches the open file.
pub struct Options {
    /// The Recent files list's file; `None` keeps the list in memory only.
    pub recent_store: Option<PathBuf>,
    pub watch_files: bool,
}

enum Job {
    Open(PathBuf),
    /// Rereads the open file after a write that landed but could not be accepted or confirmed.
    Reread,
    Observe {
        confirming_absence: bool,
    },
    Write(TodoWriteRequest, Origin),
}

/// What started a write, for what to do with its typed text afterwards.
enum Origin {
    QuickAdd(String),
    Edit,
    Other,
}

enum Outcome {
    Opened {
        file: Result<TodoFile, CoreError>,
        reread: bool,
    },
    Observed(ObserveResult),
    Written(Result<TodoWriteResult, CoreError>, Origin),
}

/// The row being edited, identified like a command target by its line and text.
struct Editing {
    line_number: u32,
    raw: String,
    error: Option<String>,
    saving: bool,
}

pub struct TodoWindow {
    session: TodoSession,
    jobs: VecDeque<Job>,
    busy: bool,
    options: Options,
    recent: RecentFiles,
    watcher: Option<(FileWatcher, Task<()>)>,
    /// Why no file is open, when one failed to open or became unreadable.
    empty_reason: Option<String>,
    notice: Option<String>,
    query: Query,
    query_error: Option<String>,
    /// Indices into the open file's items that the Query shows, in file order.
    visible: Vec<usize>,
    /// The local date when the list was last filtered.
    today: TodoDate,
    /// Position in `visible`.
    selected: usize,
    editing: Option<Editing>,
    query_input: Entity<InputState>,
    quick_add_input: Entity<InputState>,
    edit_input: Entity<InputState>,
    list_focus: FocusHandle,
    scroll: UniformListScrollHandle,
    _subscriptions: Vec<Subscription>,
}

impl TodoWindow {
    pub fn new(
        path: Option<PathBuf>,
        recent: RecentFiles,
        options: Options,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let query_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Query: +project @context pri:A due:today is:done words")
        });
        let quick_add_input =
            cx.new(|cx| InputState::new(window, cx).placeholder("Add a Todo item…"));
        let edit_input = cx.new(|cx| InputState::new(window, cx));
        let subscriptions = vec![
            cx.subscribe_in(&query_input, window, |this, input, event, _, cx| {
                if let InputEvent::Change = event {
                    let text = input.read(cx).value();
                    match Query::parse(&text) {
                        Ok(query) => {
                            this.query = query;
                            this.query_error = None;
                        }
                        Err(error) => this.query_error = Some(error.to_string()),
                    }
                    this.refresh(cx);
                }
            }),
            cx.subscribe_in(&quick_add_input, window, |this, _, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.quick_add(window, cx);
                }
            }),
            cx.subscribe_in(&edit_input, window, |this, _, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.save_edit(window, cx);
                }
            }),
            cx.observe_window_appearance(window, |_, window, cx| {
                Theme::sync_system_appearance(Some(window), cx);
            }),
        ];
        let mut this = Self {
            session: TodoSession::new(),
            jobs: VecDeque::new(),
            busy: false,
            options,
            recent,
            watcher: None,
            empty_reason: None,
            notice: None,
            query: Query::default(),
            query_error: None,
            visible: Vec::new(),
            today: row::today(),
            selected: 0,
            editing: None,
            query_input,
            quick_add_input,
            edit_input,
            list_focus: cx.focus_handle(),
            scroll: UniformListScrollHandle::new(),
            _subscriptions: subscriptions,
        };
        window.focus(&this.list_focus, cx);
        if let Some(path) = path {
            this.run(Job::Open(path), window, cx);
        }
        this
    }

    /// Queues `job` and starts it when nothing else runs.
    fn run(&mut self, job: Job, window: &mut Window, cx: &mut Context<Self>) {
        self.jobs.push_back(job);
        self.pump(window, cx);
    }

    fn pump(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        while let Some(job) = self.jobs.pop_front() {
            let work: Box<dyn FnOnce() -> Outcome + Send> = match job {
                Job::Open(path) => {
                    let request = self.session.prepare_open(&path);
                    Box::new(move || Outcome::Opened {
                        file: request.execute(),
                        reread: false,
                    })
                }
                Job::Reread => match self.session.prepare_reread() {
                    Some(request) => Box::new(move || Outcome::Opened {
                        file: request.execute(),
                        reread: true,
                    }),
                    None => continue,
                },
                Job::Observe { confirming_absence } => match self.session.prepare_observe() {
                    Some(request) if confirming_absence => {
                        let request = request.confirming_absence();
                        Box::new(move || Outcome::Observed(request.execute()))
                    }
                    Some(request) => Box::new(move || Outcome::Observed(request.execute())),
                    None => continue,
                },
                Job::Write(request, origin) => {
                    Box::new(move || Outcome::Written(request.execute(), origin))
                }
            };
            self.busy = true;
            let task = cx.background_spawn(async move { work() });
            cx.spawn_in(window, async move |this, cx| {
                let outcome = task.await;
                this.update_in(cx, |this, window, cx| {
                    this.busy = false;
                    this.accept(outcome, window, cx);
                    this.pump(window, cx);
                })
                .ok();
            })
            .detach();
            return;
        }
    }

    fn accept(&mut self, outcome: Outcome, window: &mut Window, cx: &mut Context<Self>) {
        match outcome {
            Outcome::Opened { file: Ok(file), .. } => {
                let path = file.path.clone();
                let switched = self.session.file().map(|f| &f.path) != Some(&path);
                self.session.accept_open(file);
                self.empty_reason = None;
                if switched {
                    self.editing = None;
                    self.notice = None;
                    self.selected = 0;
                    window.set_window_title(&file_name(&path));
                    self.watch(path.clone(), window, cx);
                    self.recent.add(path);
                    self.recent_changed(cx);
                }
            }
            Outcome::Opened {
                file: Err(error),
                reread,
            } => {
                if reread || self.session.file().is_none() {
                    self.close(error.to_string(), window);
                } else {
                    self.notice = Some(error.to_string());
                }
            }
            Outcome::Observed(result) => match self.session.accept_observed(result) {
                Observed::Unchanged | Observed::Stale => {}
                Observed::Changed => {
                    self.notice = Some("The Todo file changed on disk and was reloaded.".into())
                }
                Observed::Missing => {
                    cx.spawn_in(window, async move |this, cx| {
                        cx.background_executor().timer(DEBOUNCE).await;
                        this.update_in(cx, |this, window, cx| {
                            let job = Job::Observe {
                                confirming_absence: true,
                            };
                            this.run(job, window, cx);
                        })
                        .ok();
                    })
                    .detach();
                }
                Observed::Unavailable { warning } => self.close(warning, window),
            },
            Outcome::Written(result, origin) => self.accept_write(result, origin, window, cx),
        }
        self.refresh(cx);
    }

    fn accept_write(
        &mut self,
        result: Result<TodoWriteResult, CoreError>,
        origin: Origin,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let accepted = result.and_then(|result| {
            let notice = result.notice.clone();
            self.session
                .accept_write(result)
                .map(|status| (status, notice))
        });
        let (written, message) = match accepted {
            Ok((status, notice)) => (status == TodoWriteStatus::Applied, notice),
            Err(error) => {
                let landed = matches!(error, CoreError::StaleWrite { .. });
                if landed || matches!(error, CoreError::WriteUnconfirmed { .. }) {
                    self.jobs.push_front(Job::Reread);
                }
                (landed, Some(error.to_string()))
            }
        };
        match origin {
            Origin::Edit if written => {
                self.editing = None;
                self.notice = message;
                if self.edit_input.focus_handle(cx).is_focused(window) {
                    window.focus(&self.list_focus, cx);
                }
            }
            Origin::Edit => {
                if let Some(editing) = &mut self.editing {
                    editing.saving = false;
                    editing.error = message;
                }
            }
            Origin::QuickAdd(text) => {
                if written && self.quick_add_input.read(cx).value() == text {
                    self.quick_add_input
                        .update(cx, |input, cx| input.set_value("", window, cx));
                }
                self.notice = message;
            }
            Origin::Other => self.notice = message,
        }
    }

    /// Enters the empty state, showing `reason`.
    fn close(&mut self, reason: String, window: &mut Window) {
        self.session.close();
        self.watcher = None;
        self.editing = None;
        self.notice = None;
        self.empty_reason = Some(reason);
        window.set_window_title("Tuxedo");
    }

    fn watch(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        self.watcher = None;
        if !self.options.watch_files {
            return;
        }
        let (sender, signals) = async_channel::bounded(1);
        let watcher = match FileWatcher::new(&path, sender) {
            Ok(watcher) => watcher,
            Err(error) => {
                self.notice = Some(format!("External changes will not show: {error}"));
                return;
            }
        };
        let task = cx.spawn_in(window, async move |this, cx| {
            while signals.recv().await.is_ok() {
                cx.background_executor().timer(DEBOUNCE).await;
                while signals.try_recv().is_ok() {}
                let observed = this.update_in(cx, |this, window, cx| this.observe(window, cx));
                if observed.is_err() {
                    break;
                }
            }
        });
        self.watcher = Some((watcher, task));
    }

    /// Queues an observation of the open file, unless one is already waiting.
    pub fn observe(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self
            .jobs
            .iter()
            .any(|job| matches!(job, Job::Observe { .. }))
        {
            let job = Job::Observe {
                confirming_absence: false,
            };
            self.run(job, window, cx);
        }
    }

    fn recent_changed(&mut self, cx: &mut Context<Self>) {
        cx.set_menus(crate::menus(&self.recent));
        if let Some(store) = self.options.recent_store.clone() {
            let recent = self.recent.clone();
            cx.background_spawn(async move {
                // Losing the Recent files list is harmless.
                let _ = recent.save(&store);
            })
            .detach();
        }
    }

    /// Refilters the list after the file or the Query changed.
    fn refresh(&mut self, cx: &mut Context<Self>) {
        self.today = row::today();
        self.visible = match self.session.file() {
            Some(file) => self.query.filter(file, self.today),
            None => Vec::new(),
        };
        self.selected = self.selected.min(self.visible.len().saturating_sub(1));
        cx.notify();
    }

    /// The index into the open file's items of the selected row.
    fn selected_item(&self) -> Option<usize> {
        self.visible.get(self.selected).copied()
    }

    fn select(&mut self, position: usize, cx: &mut Context<Self>) {
        if position < self.visible.len() {
            self.selected = position;
            self.scroll
                .scroll_to_item(position, ScrollStrategy::Nearest);
            cx.notify();
        }
    }

    fn quick_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.quick_add_input.read(cx).value().to_string();
        let request = TodoLine::new_item(&text, row::today())
            .map_err(str::to_owned)
            .and_then(|line| {
                self.session
                    .prepare_create(line)
                    .map_err(|error| error.to_string())
            });
        match request {
            Ok(request) => self.run(Job::Write(request, Origin::QuickAdd(text)), window, cx),
            Err(message) => {
                self.notice = Some(message);
                cx.notify();
            }
        }
    }

    fn start_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(file), Some(index)) = (self.session.file(), self.selected_item()) else {
            return;
        };
        let item = &file.items[index];
        let raw = item.raw.clone();
        self.editing = Some(Editing {
            line_number: item.line_number,
            raw: raw.clone(),
            error: None,
            saving: false,
        });
        self.edit_input
            .update(cx, |input, cx| input.set_value(raw, window, cx));
        window.focus(&self.edit_input.focus_handle(cx), cx);
        cx.notify();
    }

    /// The index into the open file's items of the row being edited, while the file still holds
    /// its line unchanged.
    fn edited_item(&self) -> Option<usize> {
        let editing = self.editing.as_ref()?;
        self.index_of(editing.line_number, &editing.raw)
    }

    /// The index into the open file's items of the item on `line_number` while it reads `raw`.
    fn index_of(&self, line_number: u32, raw: &str) -> Option<usize> {
        let items = &self.session.file()?.items;
        items
            .iter()
            .position(|item| item.line_number == line_number && item.raw == raw)
    }

    fn save_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.editing.as_ref().is_none_or(|editing| editing.saving) {
            return;
        }
        let typed = self.edit_input.read(cx).value().to_string();
        let request = match (self.session.file(), self.edited_item()) {
            (Some(file), Some(index)) => TodoLine::edit_of(&typed, &file.items[index])
                .map_err(str::to_owned)
                .and_then(|line| {
                    let target = self.session.target(index).expect("the edited item exists");
                    self.session
                        .prepare_edit(target, line, row::today())
                        .map_err(|error| error.to_string())
                }),
            _ => Err("This Todo item changed on disk. Press Escape to see it.".to_owned()),
        };
        let editing = self.editing.as_mut().expect("checked above");
        match request {
            Ok(request) => {
                editing.saving = true;
                editing.error = None;
                self.run(Job::Write(request, Origin::Edit), window, cx);
            }
            Err(message) => editing.error = Some(message),
        }
        cx.notify();
    }

    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.editing.as_ref().is_some_and(|editing| !editing.saving) {
            self.editing = None;
        }
        window.focus(&self.list_focus, cx);
        cx.notify();
    }

    fn toggle_complete(&mut self, index: usize, window: &mut Window, cx: &mut Context<Self>) {
        let (Some(file), Some(target)) = (self.session.file(), self.session.target(index)) else {
            return;
        };
        let completed = !file.items[index].completed;
        let request = self
            .session
            .prepare_completion(target, completed, row::today());
        self.run_command(request, window, cx);
    }

    fn delete(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(target) = self.selected_item().and_then(|i| self.session.target(i)) {
            let request = self.session.prepare_delete(target);
            self.run_command(request, window, cx);
        }
    }

    fn undo(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.session.file().is_some() {
            let request = self.session.prepare_undo();
            self.run_command(request, window, cx);
        }
    }

    fn run_command(
        &mut self,
        request: Result<TodoWriteRequest, CoreError>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match request {
            Ok(request) => self.run(Job::Write(request, Origin::Other), window, cx),
            Err(error) => {
                self.notice = Some(error.to_string());
                cx.notify();
            }
        }
    }

    pub fn open(&mut self, path: PathBuf, window: &mut Window, cx: &mut Context<Self>) {
        self.run(Job::Open(path), window, cx);
    }

    fn clear_recent(&mut self, cx: &mut Context<Self>) {
        self.recent.clear();
        self.recent_changed(cx);
    }

    pub fn open_dialog(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        cx.spawn_in(window, async move |this, cx| {
            if let Ok(Ok(Some(mut paths))) = paths.await {
                if let Some(path) = paths.pop() {
                    this.update_in(cx, |this, window, cx| this.open(path, window, cx))
                        .ok();
                }
            }
        })
        .detach();
    }

    fn about(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let detail = format!("Version {}", env!("CARGO_PKG_VERSION"));
        drop(window.prompt(PromptLevel::Info, "Tuxedo", Some(&detail), &["OK"], cx));
    }
}

fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}
