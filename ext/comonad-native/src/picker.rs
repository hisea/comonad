//! The branch and worktree picker's rows: grouping, ordering by where the
//! reader was last, the text each row is fuzzy matched by, and the ranking
//! when the user types. All of it runs here, off the UI thread, so a
//! repository with thousands of refs never loops in QuickJS: `begin` reads the
//! repository once, and `query` returns only the rows the popover draws.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use nsh_core::prelude::*;

use crate::git::{self, GitBranch, GitCommit, GitOverview, GitWorktree};
use crate::quick_open;

/// The remote rows the empty picker shows before "type to filter".
const REMOTE_SHOWN: usize = 6;
/// The local branches the empty picker shows before "type to filter". The
/// current and recently chosen ones come first, so the useful rows stay.
const BRANCH_SHOWN: usize = 50;
/// The worktrees the empty picker shows, most recently used first.
const WORKTREE_SHOWN: usize = 20;
/// The agent worktrees an expanded agent group shows.
const AGENT_SHOWN: usize = 10;
/// How many `git status` calls one picker runs at once.
const DIRTY_WORKERS: usize = 2;

/// One row of the picker, with everything its line draws.
#[derive(Clone, Debug, JsObject)]
pub struct PickerRow {
    /// `worktree`, `agent`, `branch`, `remote` or `more`.
    pub kind: String,
    /// The worktree's path, the branch's name, or the truncated group
    /// (`worktrees`, `agent`, `branches`, `remotes`); empty for the agent row.
    pub key: String,
    /// What the row shows in bold: the worktree's folder name or the branch's name.
    pub name: String,
    /// A worktree's branch, when it has one.
    pub branch: Option<String>,
    pub detached: bool,
    pub bare: bool,
    pub head: String,
    pub short: String,
    pub missing: bool,
    pub prunable: String,
    pub dirty: u32,
    pub remote: bool,
    /// The row is where the reader is looking.
    pub current: bool,
    pub subject: String,
    pub author: String,
    pub date: String,
    pub sha: String,
    /// The agent row's number of worktrees, or a summary row's hidden count.
    pub count: u32,
    /// The agent row is expanded.
    pub open: bool,
    /// The text fuzzy matching scores; not drawn.
    pub text: String,
    /// The matched characters, in UTF-16 units.
    pub positions: Vec<u32>,
    /// A branch's distance from its upstream, as `↑3 ↓1`.
    pub track: String,
}

/// The repository as the picker first draws it.
#[derive(Clone, Debug, JsObject)]
pub struct PickerListing {
    /// `ok`, `not-repo` or `error`.
    pub state: String,
    pub message: String,
    pub not_repo: bool,
    pub root: String,
    /// The primary checkout's root: worktrees inside it are named relative to it.
    pub main_root: String,
    /// The user's home folder, which paths are shortened by.
    pub home: String,
    /// When the repository last fetched, in milliseconds since 1970; 0 when it never did.
    pub fetched: f64,
    /// The rows the empty search field shows.
    pub rows: Vec<PickerRow>,
    /// The agent worktrees start folded; a group of more than [`AGENT_SHOWN`]
    /// starts collapsed.
    pub agent_open: bool,
    /// Every worktree's dirty state is already in `rows`, so the first query
    /// need not reload them. Only a repository without worktrees is ready at
    /// `begin`: the counts are read by the first query, so opening the picker
    /// never waits for `git status` in every worktree.
    pub dirty_ready: bool,
    /// Every local branch, for "N more · type to filter".
    pub branch_total: u32,
    /// Every remote branch, for "N more · type to filter".
    pub remote_total: u32,
}

/// The picker's rows, read and ranked off the UI thread.
#[module]
pub struct Picker;

#[module]
impl Picker {
    /// Reads `folder`'s repository and keeps its ordered rows under `id`.
    /// `recent_*` are the keys chosen lately, most recent first.
    pub fn begin(
        id: String,
        folder: String,
        recent_worktrees: Vec<String>,
        recent_branches: Vec<String>,
        recent_remotes: Vec<String>,
    ) -> Later<PickerListing> {
        Later::new(async move {
            blocking(move || begin(&id, &folder, recent_worktrees, recent_branches, recent_remotes))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The rows for `query`: the grouped list when it is empty, else the best
    /// `limit` fuzzy matches. `agent_open` expands the agent worktrees.
    ///
    /// They come back at once, with the dirty counts already read: the counts
    /// of the worktrees the rows draw that are not known yet are read in the
    /// background and wait in `dirty`, so typing and expanding never wait for
    /// a `git status`.
    pub fn query(
        id: String,
        query: String,
        agent_open: bool,
        limit: u32,
    ) -> Later<Vec<PickerRow>> {
        Later::new(async move {
            let rows = blocking(move || rows_for(&id, &query, agent_open, limit as usize))
                .await
                .map_err(|e| e.to_string())?;
            Ok::<_, String>(rows)
        })
    }

    /// The dirty counts read since this was last called: the ones the rows
    /// were waiting for. Takes only the session's map, so it never waits for
    /// the `git status` calls themselves.
    pub fn dirty(id: String) -> Vec<DirtyUpdate> {
        let Some(session) = session(&id) else {
            return Vec::new();
        };
        let mut session = session.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut session.pending)
    }

    /// Forgets the rows kept for `id`, and ends the `git status` calls still
    /// reading its worktrees' counts: the queue is dropped, the running
    /// statuses are killed, and their workers go as they see it closed. The
    /// lock is taken only for those few words, never for a `git status`.
    pub fn finish(id: String) {
        let session = sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
        if let Some(session) = session {
            let mut session = session.lock().unwrap_or_else(|e| e.into_inner());
            session.closed = true;
            session.queue.clear();
            session.cancel.store(true, Ordering::Relaxed);
        }
    }

    /// For the tests: keeps a synthetic repository of `normal` ordinary
    /// worktrees and `agent` under `.operad-worktrees` under `id`, without
    /// touching a disk, whose dirty counts take `slow_ms` each and come to 1.
    /// A query must return its rows without waiting for them.
    pub fn fixture_slow(id: String, normal: u32, agent: u32, slow_ms: u32) -> PickerListing {
        // The folders do not exist, but a read is asked for them: the test is
        // about the waiting, not about `git status`.
        let mut worktrees: Vec<GitWorktree> = Vec::new();
        for index in 0..normal {
            let mut worktree = fixture_worktree(format!("/repo/wt-{index}"), index == 0);
            worktree.missing = false;
            worktrees.push(worktree);
        }
        for index in 0..agent {
            let mut worktree =
                fixture_worktree(format!("/repo/.operad-worktrees/agent-{index}"), false);
            worktree.missing = false;
            worktrees.push(worktree);
        }
        let overview = GitOverview {
            state: "ok".to_owned(),
            message: String::new(),
            root: "/repo/wt-0".to_owned(),
            main_root: String::new(),
            head: String::new(),
            short: String::new(),
            branch: Some("main".to_owned()),
            detached: false,
            worktrees,
            branches: vec![fixture_branch()],
            remotes: Vec::new(),
        };
        let agent_open = agent as usize <= AGENT_SHOWN;
        let mut session = Session {
            overview,
            recent_worktrees: Vec::new(),
            recent_branches: Vec::new(),
            recent_remotes: Vec::new(),
            dirty: HashMap::new(),
            running: HashSet::new(),
            queue: VecDeque::new(),
            workers: 0,
            statuses: 0,
            closed: false,
            cancel: Arc::new(AtomicBool::new(false)),
            pending: Vec::new(),
            slow_dirty: Some(slow_ms),
            max_statuses: 0,
            statuses_run: 0,
        };
        let listing = PickerListing {
            state: "ok".to_owned(),
            message: String::new(),
            not_repo: false,
            root: session.overview.root.clone(),
            main_root: "/repo".to_owned(),
            home: String::new(),
            fetched: 0.0,
            rows: session.rows("", agent_open, 0, false),
            agent_open,
            dirty_ready: true,
            branch_total: 1,
            remote_total: 0,
        };
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, Arc::new(Mutex::new(session)));
        listing
    }

    /// For the tests: keeps a synthetic repository of `normal` ordinary
    /// worktrees and `agent` under `.operad-worktrees` under `id`, without
    /// touching a disk. `current_agent` makes the first agent worktree the one
    /// the reader is in.
    pub fn fixture(id: String, normal: u32, agent: u32, current_agent: bool) -> PickerListing {
        let mut worktrees: Vec<GitWorktree> = Vec::new();
        for index in 0..normal {
            worktrees.push(fixture_worktree(
                format!("/repo/wt-{index}"),
                !current_agent && index == 0,
            ));
        }
        for index in 0..agent {
            worktrees.push(fixture_worktree(
                format!("/repo/.operad-worktrees/agent-{index}"),
                current_agent && index == 0,
            ));
        }
        let root = if current_agent && agent > 0 {
            "/repo/.operad-worktrees/agent-0".to_owned()
        } else if normal > 0 {
            "/repo/wt-0".to_owned()
        } else {
            "/repo".to_owned()
        };
        let agent_open = agent as usize <= AGENT_SHOWN;
        let overview = GitOverview {
            state: "ok".to_owned(),
            message: String::new(),
            root,
            main_root: String::new(),
            head: String::new(),
            short: String::new(),
            branch: Some("main".to_owned()),
            detached: false,
            worktrees,
            branches: vec![fixture_branch()],
            remotes: Vec::new(),
        };
        let mut session = Session {
            overview,
            recent_worktrees: Vec::new(),
            recent_branches: Vec::new(),
            recent_remotes: Vec::new(),
            dirty: HashMap::new(),
            running: HashSet::new(),
            queue: VecDeque::new(),
            workers: 0,
            statuses: 0,
            closed: false,
            cancel: Arc::new(AtomicBool::new(false)),
            pending: Vec::new(),
            slow_dirty: None,
            max_statuses: 0,
            statuses_run: 0,
        };
        let listing = PickerListing {
            state: "ok".to_owned(),
            message: String::new(),
            not_repo: false,
            root: session.overview.root.clone(),
            main_root: "/repo".to_owned(),
            home: String::new(),
            fetched: 0.0,
            rows: session.rows("", agent_open, 0, false),
            agent_open,
            dirty_ready: true,
            branch_total: 1,
            remote_total: 0,
        };
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, Arc::new(Mutex::new(session)));
        listing
    }
}

fn fixture_worktree(path: String, current: bool) -> GitWorktree {
    GitWorktree {
        path,
        branch: Some("main".to_owned()),
        detached: false,
        bare: false,
        head: String::new(),
        short: String::new(),
        missing: true,
        current,
        primary: false,
        prunable: String::new(),
        dirty: 0,
    }
}

fn fixture_branch() -> GitBranch {
    GitBranch {
        track: String::new(),
        name: "main".to_owned(),
        remote: false,
        current: true,
        commit: GitCommit {
            subject: "Initial".to_owned(),
            author: "Test".to_owned(),
            date: "now".to_owned(),
            sha: String::new(),
            short: String::new(),
        },
    }
}

struct Session {
    overview: GitOverview,
    recent_worktrees: Vec<String>,
    recent_branches: Vec<String>,
    recent_remotes: Vec<String>,
    /// The dirty counts read so far, so a keystroke never repeats `git status`
    /// for a worktree it already asked about.
    dirty: HashMap<String, u32>,
    /// The worktrees whose count is being read now: a second query asks for no
    /// second `git status` of them. What waits is in `queue`, and only there,
    /// so a path dropped from the screen is queued again when it comes back.
    running: HashSet<String>,
    /// What the rows on screen want, in the order they asked. Each query
    /// replaces it, so what was drawn before and is gone now never starts.
    queue: VecDeque<String>,
    /// The workers alive for this session, and the ones inside `git status`.
    workers: usize,
    statuses: usize,
    /// The picker was closed: the queue goes and the running statuses die.
    closed: bool,
    cancel: Arc<AtomicBool>,
    /// The counts read since `dirty` was last called.
    pending: Vec<DirtyUpdate>,
    /// The tests' repository: how long a count read takes, on no disk.
    slow_dirty: Option<u32>,
    /// For the tests: the most statuses that ever ran at once, and how many
    /// ran in all.
    max_statuses: usize,
    statuses_run: u64,
}

/// A worktree's dirty count that a query found it did not have: it is read in
/// the background and handed to the popover, which draws the rows meanwhile.
#[derive(Clone, Debug, JsObject)]
pub struct DirtyUpdate {
    /// The worktree's path, as the row's key.
    pub path: String,
    /// Its uncommitted files; 0 when they could not be counted.
    pub dirty: u32,
}

/// Each picker's rows are behind a lock of their own: a query on a blocking
/// thread never blocks another picker, nor `finish`, which only takes one out
/// of this map.
fn sessions() -> &'static Mutex<HashMap<String, Arc<Mutex<Session>>>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Arc<Mutex<Session>>>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The session kept under `id`, or `None` when it was forgotten.
fn session(id: &str) -> Option<Arc<Mutex<Session>>> {
    sessions()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(id)
        .cloned()
}

fn begin(
    id: &str,
    folder: &str,
    recent_worktrees: Vec<String>,
    recent_branches: Vec<String>,
    recent_remotes: Vec<String>,
) -> Result<PickerListing, String> {
    // The picker shows the worktrees themselves: it reads git now, never a
    // list kept from a moment ago, and the folder it switches to reuses it.
    let overview = git::overview(folder, true)?;
    let dirty_ready = overview.worktrees.is_empty();
    // The agent worktrees start folded away.
    let agent_open = false;
    let listing = PickerListing {
        state: overview.state.clone(),
        message: overview.message.clone(),
        not_repo: overview.state == "not-repo",
        root: overview.root.clone(),
        main_root: overview.main_root.clone(),
        home: std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_default(),
        fetched: fetched_at(&overview.root),
        rows: Vec::new(),
        agent_open,
        dirty_ready,
        branch_total: overview.branches.len() as u32,
        remote_total: overview.remotes.len() as u32,
    };
    let mut session = Session {
        dirty: HashMap::new(),
        running: HashSet::new(),
        queue: VecDeque::new(),
        workers: 0,
        statuses: 0,
        closed: false,
        cancel: Arc::new(AtomicBool::new(false)),
        pending: Vec::new(),
        slow_dirty: None,
        max_statuses: 0,
        statuses_run: 0,
        overview,
        recent_worktrees,
        recent_branches,
        recent_remotes,
    };
    // The rows open at once: no `git status` for the worktrees they draw. The
    // first query reads the dirty counts and fills them in, so a repository
    // with thousands of worktrees still opens the picker within its budget.
    let listing = PickerListing {
        rows: session.rows("", agent_open, 0, false),
        ..listing
    };
    sessions()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.to_owned(), Arc::new(Mutex::new(session)));
    Ok(listing)
}

fn rows_for(id: &str, query: &str, agent_open: bool, limit: usize) -> Vec<PickerRow> {
    let Some(session) = session(id) else {
        return Vec::new();
    };
    // The rows are built and returned at once, with the counts already read;
    // the counts still missing are queued, and the pool reads two at a time in
    // the background. Nothing here waits for a `git status`.
    let (mut rows, start) = {
        let mut session = session.lock().unwrap_or_else(|e| e.into_inner());
        let rows = session.rows(query, agent_open, limit, false);
        session.plan_dirty(&rows);
        (rows, session.reserve_workers())
    };
    for _ in 0..start {
        spawn_dirty_worker(Arc::clone(&session));
    }
    {
        let session = session.lock().unwrap_or_else(|e| e.into_inner());
        session.fill_row_dirty(&mut rows);
    }
    rows
}

/// One of the picker's at most `DIRTY_WORKERS` readers: it takes the next
/// path the rows on screen want, reads its count, and hands it to the session
/// for `dirty`. It leaves when the queue is empty or the picker is closed, and
/// a closed picker's `cancel` kills the `git status` it is in.
fn spawn_dirty_worker(session: Arc<Mutex<Session>>) {
    // Its slot is already counted in `workers` (`reserve_workers`).
    std::thread::spawn(move || loop {
        let next = {
            let mut state = session.lock().unwrap_or_else(|e| e.into_inner());
            if state.closed {
                state.workers -= 1;
                return;
            }
            match state.queue.pop_front() {
                Some(path) => {
                    state.running.insert(path.clone());
                    state.statuses += 1;
                    state.max_statuses = state.max_statuses.max(state.statuses);
                    Some((path, Arc::clone(&state.cancel), state.slow_dirty))
                }
                None => {
                    state.workers -= 1;
                    return;
                }
            }
        };
        let Some((path, cancel, slow)) = next else {
            return;
        };
        let dirty = match slow {
            // The tests' repository: a read that takes its time, off a disk.
            Some(ms) => {
                let mut waited = 0u32;
                while waited < ms && !cancel.load(Ordering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                    waited += 5;
                }
                1
            }
            None => git::worktree_dirty_or_cancel(&path, &cancel),
        };
        let mut state = session.lock().unwrap_or_else(|e| e.into_inner());
        state.statuses -= 1;
        state.statuses_run += 1;
        state.running.remove(&path);
        if !cancel.load(Ordering::Relaxed) {
            state.apply_dirty(&path, dirty);
            state.pending.push(DirtyUpdate { path, dirty });
        }
    });
}

impl Session {
    fn rows(
        &mut self,
        query: &str,
        agent_open: bool,
        limit: usize,
        with_dirty: bool,
    ) -> Vec<PickerRow> {
        if self.overview.state != "ok" {
            return Vec::new();
        }
        let query = query.trim();
        if query.is_empty() {
            self.empty_rows(agent_open, with_dirty)
        } else {
            self.ranked_rows(query, limit)
        }
    }

    /// Worktrees, then branches, then remote branches, at the scale the
    /// popover draws: the current and recent rows first, and one summary row
    /// per group that was cut short. Typing searches every row.
    fn empty_rows(&mut self, agent_open: bool, with_dirty: bool) -> Vec<PickerRow> {
        let ordered = self.ordered_worktrees();
        let (normal, agent): (Vec<&GitWorktree>, Vec<&GitWorktree>) =
            ordered.into_iter().partition(|w| !is_agent_worktree(&w.path));
        // A collapsed agent group must still show where the reader is.
        let current_agent = if agent_open {
            None
        } else {
            agent
                .iter()
                .copied()
                .find(|w| w.current)
        };
        let mut rows: Vec<PickerRow> = Vec::new();
        let normal_shown = normal.len().min(WORKTREE_SHOWN);
        for worktree in normal.iter().take(normal_shown) {
            rows.push(self.worktree_row(worktree));
        }
        if normal.len() > normal_shown {
            rows.push(self.more_row("worktrees", normal.len() - normal_shown));
        }
        if !agent.is_empty() {
            rows.push(self.agent_row(agent.len(), agent_open));
            if let Some(current) = current_agent {
                rows.push(self.worktree_row(current));
            }
            if agent_open {
                let shown = agent.len().min(AGENT_SHOWN);
                for worktree in agent.iter().take(shown) {
                    rows.push(self.worktree_row(worktree));
                }
                if agent.len() > shown {
                    rows.push(self.more_row("agent", agent.len() - shown));
                }
            }
        }
        let branches = self.ordered_branches();
        let shown = branches.len().min(BRANCH_SHOWN);
        for branch in branches.iter().take(shown) {
            rows.push(self.branch_row(branch, "branch"));
        }
        if branches.len() > shown {
            rows.push(self.more_row("branches", branches.len() - shown));
        }
        let remotes = self.ordered_remotes();
        let shown = remotes.len().min(REMOTE_SHOWN);
        for branch in remotes.iter().take(shown) {
            rows.push(self.branch_row(branch, "remote"));
        }
        if remotes.len() > shown {
            rows.push(self.more_row("remotes", remotes.len() - shown));
        }
        if with_dirty {
            self.fill_row_dirty(&mut rows);
        }
        rows
    }

    /// Queues what the rows on screen want and do not have: what was queued
    /// for rows no longer on screen is dropped before it starts, and what is
    /// already queued or running is asked for once.
    fn plan_dirty(&mut self, rows: &[PickerRow]) {
        if self.closed {
            return;
        }
        let mut wanted: Vec<String> = Vec::new();
        for row in rows.iter().filter(|row| row.kind == "worktree") {
            let path = &row.key;
            if self.dirty.contains_key(path) || wanted.contains(path) {
                continue;
            }
            let eligible = self
                .overview
                .worktrees
                .iter()
                .find(|w| &w.path == path)
                .is_some_and(|worktree| !worktree.missing && !worktree.bare);
            if !eligible {
                self.dirty.insert(path.clone(), 0);
                continue;
            }
            wanted.push(path.clone());
        }
        // The queue is the rows on screen: what scrolled away or was filtered
        // out of this query goes before it costs a `git status`, and is asked
        // for again when it shows again, since only the queue holds it.
        self.queue.retain(|path| wanted.contains(path));
        for path in wanted {
            if self.running.contains(&path) || self.queue.contains(&path) {
                continue;
            }
            self.queue.push_back(path);
        }
    }

    /// Starts as many readers as the pool has room for, reserving their slots
    /// here so two queries at once can never start more than `DIRTY_WORKERS`.
    fn reserve_workers(&mut self) -> usize {
        if self.closed {
            return 0;
        }
        let start = DIRTY_WORKERS
            .saturating_sub(self.workers)
            .min(self.queue.len());
        self.workers += start;
        start
    }

    /// Keeps the count read for `path`, so no keystroke repeats `git status`
    /// for a worktree it already asked about.
    fn apply_dirty(&mut self, path: &str, dirty: u32) {
        self.dirty.insert(path.to_owned(), dirty);
        self.running.remove(path);
        if let Some(worktree) = self
            .overview
            .worktrees
            .iter_mut()
            .find(|w| w.path == path)
        {
            worktree.dirty = dirty;
        }
    }

    /// Gives the worktree rows drawn the dirty counts already read.
    fn fill_row_dirty(&self, rows: &mut [PickerRow]) {
        for row in rows.iter_mut().filter(|row| row.kind == "worktree") {
            if let Some(dirty) = self.dirty.get(&row.key) {
                row.dirty = *dirty;
            }
        }
    }

    /// The best `limit` rows for `query`, best first.
    fn ranked_rows(&mut self, query: &str, limit: usize) -> Vec<PickerRow> {
        let mut candidates: Vec<PickerRow> = Vec::new();
        for worktree in &self.overview.worktrees {
            candidates.push(self.worktree_row(worktree));
        }
        for branch in &self.overview.branches {
            candidates.push(self.branch_row(branch, "branch"));
        }
        for branch in &self.overview.remotes {
            candidates.push(self.branch_row(branch, "remote"));
        }
        let texts: Vec<String> = candidates.iter().map(|row| row.text.clone()).collect();
        let mut rows: Vec<PickerRow> = quick_open::rank_texts(&texts, query, limit)
            .into_iter()
            .map(|ranked| {
                let mut row = candidates[ranked.index].clone();
                row.positions = ranked.positions;
                row
            })
            .collect();
        self.fill_row_dirty(&mut rows);
        rows
    }

    fn ordered_worktrees(&self) -> Vec<&GitWorktree> {
        let mut list: Vec<&GitWorktree> = self.overview.worktrees.iter().collect();
        list.sort_by(|a, b| {
            let a_current = a.current;
            let b_current = b.current;
            b_current
                .cmp(&a_current)
                .then_with(|| self.worktree_rank(a).cmp(&self.worktree_rank(b)))
                .then_with(|| a.path.cmp(&b.path))
        });
        list
    }

    fn ordered_branches(&self) -> Vec<GitBranch> {
        let mut current: Option<GitBranch> = None;
        let mut others: Vec<GitBranch> = Vec::new();
        for branch in &self.overview.branches {
            if branch.current {
                current = Some(branch.clone());
            } else {
                others.push(branch.clone());
            }
        }
        // Stable: equal recency keeps git's own committer-date order. A rank
        // of 0 means most recently chosen, so ascending puts it first.
        others.sort_by(|a, b| self.branch_rank(&a.name).cmp(&self.branch_rank(&b.name)));
        let mut list: Vec<GitBranch> = Vec::new();
        if let Some(current) = current {
            list.push(current);
        }
        list.extend(others);
        list
    }

    fn ordered_remotes(&self) -> Vec<GitBranch> {
        let mut list: Vec<GitBranch> = self.overview.remotes.clone();
        list.sort_by(|a, b| self.remote_rank(&a.name).cmp(&self.remote_rank(&b.name)));
        list
    }

    fn worktree_rank(&self, worktree: &GitWorktree) -> usize {
        rank(&self.recent_worktrees, &worktree.path)
    }

    fn branch_rank(&self, branch: &str) -> usize {
        rank(&self.recent_branches, branch)
    }

    fn remote_rank(&self, branch: &str) -> usize {
        rank(&self.recent_remotes, branch)
    }

    fn worktree_row(&self, worktree: &GitWorktree) -> PickerRow {
        let name = worktree_name(&worktree.path);
        let commit = worktree
            .branch
            .as_ref()
            .and_then(|name| self.overview.branches.iter().find(|b| &b.name == name))
            .map(|b| &b.commit);
        let (subject, author, date, sha) = match commit {
            Some(commit) => (
                commit.subject.clone(),
                commit.author.clone(),
                commit.date.clone(),
                commit.sha.clone(),
            ),
            None => (String::new(), String::new(), String::new(), String::new()),
        };
        PickerRow {
            kind: "worktree".to_owned(),
            key: worktree.path.clone(),
            name: name.clone(),
            branch: worktree.branch.clone(),
            detached: worktree.detached,
            bare: worktree.bare,
            head: worktree.head.clone(),
            short: worktree.short.clone(),
            missing: worktree.missing,
            prunable: worktree.prunable.clone(),
            dirty: worktree.dirty,
            remote: false,
            current: worktree.current,
            subject,
            author,
            date,
            sha,
            count: 0,
            open: false,
            text: format!(
                "{} {} {}",
                name,
                worktree.path,
                worktree.branch.clone().unwrap_or_default()
            ),
            positions: Vec::new(),
            track: String::new(),
        }
    }

    fn branch_row(&self, branch: &GitBranch, kind: &str) -> PickerRow {
        PickerRow {
            kind: kind.to_owned(),
            key: branch.name.clone(),
            name: branch.name.clone(),
            branch: None,
            detached: false,
            bare: false,
            head: String::new(),
            short: branch.commit.short.clone(),
            missing: false,
            prunable: String::new(),
            dirty: 0,
            remote: branch.remote,
            current: branch.current,
            subject: branch.commit.subject.clone(),
            author: branch.commit.author.clone(),
            date: branch.commit.date.clone(),
            sha: branch.commit.sha.clone(),
            count: 0,
            open: false,
            text: format!(
                "{} {} {}",
                branch.name, branch.commit.subject, branch.commit.author
            ),
            positions: Vec::new(),
            track: branch.track.clone(),
        }
    }

    fn more_row(&self, group: &str, count: usize) -> PickerRow {
        PickerRow {
            kind: "more".to_owned(),
            key: group.to_owned(),
            name: String::new(),
            branch: None,
            detached: false,
            bare: false,
            head: String::new(),
            short: String::new(),
            missing: false,
            prunable: String::new(),
            dirty: 0,
            remote: false,
            current: false,
            subject: String::new(),
            author: String::new(),
            date: String::new(),
            sha: String::new(),
            count: count as u32,
            open: false,
            text: String::new(),
            positions: Vec::new(),
            track: String::new(),
        }
    }

    fn agent_row(&self, count: usize, open: bool) -> PickerRow {
        PickerRow {
            kind: "agent".to_owned(),
            key: String::new(),
            name: "Agent worktrees".to_owned(),
            branch: None,
            detached: false,
            bare: false,
            head: String::new(),
            short: String::new(),
            missing: false,
            prunable: String::new(),
            dirty: 0,
            remote: false,
            current: false,
            subject: String::new(),
            author: String::new(),
            date: String::new(),
            sha: String::new(),
            count: count as u32,
            open,
            text: String::new(),
            positions: Vec::new(),
            track: String::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    /// A query comes back before the counts are read, and the counts arrive
    /// afterwards for the popover.
    #[test]
    fn a_query_returns_before_a_slow_dirty_read() {
        let _alone = crate::testing::alone();
        let id = format!("slow-{}", std::process::id());
        Picker::fixture_slow(id.clone(), 2, 2, 300);
        let (took, rows) = crate::testing::timed(|| rows_for(&id, "", true, 50));
        // The read takes 300 ms: the rows must not have waited for it.
        crate::testing::expect_within_budget("rows during a slow dirty read", took, Duration::from_millis(100));
        assert!(rows.iter().any(|row| row.kind == "worktree"));
        assert!(Picker::dirty(id.clone()).is_empty());
        // The counts are taken once: look until they are there.
        let arrived = crate::testing::wait_until(|| !Picker::dirty(id.clone()).is_empty());
        assert!(arrived, "no counts arrived");
        Picker::finish(id);
    }

    /// A picker whose repository has two worktrees that can be read.
    fn test_session() -> Session {
        let worktree = |path: &str, current: bool| GitWorktree {
            path: path.to_owned(),
            branch: Some("main".to_owned()),
            detached: false,
            bare: false,
            head: String::new(),
            short: String::new(),
            missing: false,
            current,
            primary: false,
            prunable: String::new(),
            dirty: 0,
        };
        Session {
            overview: GitOverview {
                state: "ok".to_owned(),
                message: String::new(),
                root: "/repo/main".to_owned(),
                main_root: String::new(),
                head: String::new(),
                short: String::new(),
                branch: Some("main".to_owned()),
                detached: false,
                worktrees: vec![
                    worktree("/repo/main", true),
                    worktree("/repo/.operad-worktrees/agent-0", false),
                ],
                branches: vec![fixture_branch()],
                remotes: Vec::new(),
            },
            recent_worktrees: Vec::new(),
            recent_branches: Vec::new(),
            recent_remotes: Vec::new(),
            dirty: HashMap::new(),
            running: HashSet::new(),
            queue: VecDeque::new(),
            workers: 0,
            statuses: 0,
            closed: false,
            cancel: Arc::new(AtomicBool::new(false)),
            pending: Vec::new(),
            slow_dirty: None,
            max_statuses: 0,
            statuses_run: 0,
        }
    }

    /// Two queries whose dirty-count reads overlap must queue one read per
    /// worktree: a keystroke while the first query's counts are queued must
    /// not add a second `git status` of the same worktree.
    #[test]
    fn overlapping_queries_share_one_dirty_read() {
        let mut session = test_session();
        let rows = session.rows("", true, 50, false);
        session.plan_dirty(&rows);
        assert_eq!(session.queue.len(), 2);
        session.plan_dirty(&rows);
        assert_eq!(session.queue.len(), 2);
        // What a read answers is kept, and the rows show it.
        let queued: Vec<String> = session.queue.drain(..).collect();
        for path in &queued {
            session.apply_dirty(path, 2);
        }
        let mut rows = session.rows("", true, 50, false);
        session.fill_row_dirty(&mut rows);
        assert!(rows
            .iter()
            .filter(|row| row.kind == "worktree")
            .all(|row| row.dirty == 2));
        session.plan_dirty(&rows);
        assert!(session.queue.is_empty());
    }

    /// A picker with `count` worktrees whose counts take `slow_ms` each.
    fn slow_picker(id: &str, count: u32, slow_ms: u32) {
        let mut worktrees: Vec<GitWorktree> = Vec::new();
        for index in 0..count {
            let mut worktree = fixture_worktree(format!("/repo/wt-{index}"), index == 0);
            worktree.missing = false;
            worktrees.push(worktree);
        }
        let overview = GitOverview {
            state: "ok".to_owned(),
            message: String::new(),
            root: "/repo/wt-0".to_owned(),
            main_root: String::new(),
            head: String::new(),
            short: String::new(),
            branch: Some("main".to_owned()),
            detached: false,
            worktrees,
            branches: vec![fixture_branch()],
            remotes: Vec::new(),
        };
        let session = Session {
            overview,
            recent_worktrees: Vec::new(),
            recent_branches: Vec::new(),
            recent_remotes: Vec::new(),
            dirty: HashMap::new(),
            running: HashSet::new(),
            queue: VecDeque::new(),
            workers: 0,
            statuses: 0,
            closed: false,
            cancel: Arc::new(AtomicBool::new(false)),
            pending: Vec::new(),
            slow_dirty: Some(slow_ms),
            max_statuses: 0,
            statuses_run: 0,
        };
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.to_owned(), Arc::new(Mutex::new(session)));
    }

    /// Rapid queries from several threads at once reserve their slots under
    /// the session's lock, so the pool never grows past its two readers.
    #[test]
    fn concurrent_queries_never_start_more_than_two_readers() {
        let id = format!("pool-wide-{}", std::process::id());
        slow_picker(&id, 200, 30);
        let watcher = session(&id).unwrap();
        let shared = id.clone();
        let mut threads = Vec::new();
        for _ in 0..8 {
            let shared = shared.clone();
            threads.push(std::thread::spawn(move || {
                for _ in 0..5 {
                    let _ = rows_for(&shared, "", true, 50);
                }
            }));
        }
        for thread in threads {
            thread.join().unwrap();
        }
        crate::testing::wait_until(|| {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            state.queue.is_empty() && state.statuses == 0 && state.workers == 0
        });
        {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            assert!(state.statuses_run > 0, "no count was read");
            assert!(
                state.max_statuses <= DIRTY_WORKERS,
                "{} statuses ran at once",
                state.max_statuses
            );
            assert!(state.workers <= DIRTY_WORKERS, "{} workers", state.workers);
        }
        Picker::finish(id);
    }

    /// A worktree filtered out while its count waits is asked for again when
    /// it comes back: only the queue holds what was asked for.
    #[test]
    fn a_dropped_row_is_read_when_it_shows_again() {
        let mut session = test_session();
        let rows = session.rows("", true, 50, false);
        session.plan_dirty(&rows);
        assert_eq!(session.queue.len(), 2);
        let one: Vec<PickerRow> = rows
            .iter()
            .filter(|row| row.key == "/repo/main")
            .cloned()
            .collect();
        assert_eq!(one.len(), 1);
        // The query no longer draws the agent worktree: it leaves the queue.
        session.plan_dirty(&one);
        assert_eq!(session.queue.len(), 1);
        // It shows again: it is queued again, not left marked as asked for.
        session.plan_dirty(&rows);
        assert_eq!(session.queue.len(), 2);
    }

    /// A query after another over a large repository never runs more than the
    /// pool's two `git status` calls, and what the second query no longer
    /// draws is dropped from the queue before it starts.
    #[test]
    fn dirty_reads_run_two_at_a_time_and_follow_the_rows() {
        let id = format!("pool-{}", std::process::id());
        slow_picker(&id, 200, 20);
        let watcher = session(&id).unwrap();
        for round in 0..20 {
            // Two result sets that draw different worktrees, as typing does.
            let query = if round % 2 == 0 { "wt-1" } else { "" };
            let rows = rows_for(&id, query, true, 50);
            assert!(!rows.is_empty());
            crate::testing::elapse(std::time::Duration::from_millis(2));
        }
        // Wait for the queue to drain and the workers to go.
        crate::testing::wait_until(|| {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            state.queue.is_empty() && state.statuses == 0 && state.workers == 0
        });
        {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            assert!(state.statuses_run > 0, "no count was read");
            assert!(
                state.max_statuses <= DIRTY_WORKERS,
                "{} statuses ran at once",
                state.max_statuses
            );
            assert_eq!(state.statuses, 0);
        }
        Picker::finish(id);
    }

    /// Closing the picker ends its readers: the queue goes, the statuses are
    /// cancelled, and no worker is left of the session.
    #[test]
    fn closing_the_picker_ends_its_dirty_reads() {
        let id = format!("pool-close-{}", std::process::id());
        slow_picker(&id, 40, 300);
        let watcher = session(&id).unwrap();
        rows_for(&id, "", true, 50);
        {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            assert!(!state.queue.is_empty() || state.statuses > 0);
        }
        Picker::finish(id.clone());
        assert!(session(&id).is_none());
        crate::testing::wait_until(|| {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            state.closed && state.statuses == 0 && state.workers == 0
        });
        let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
        assert!(state.closed);
        assert!(state.queue.is_empty());
        assert_eq!(state.statuses, 0, "a status was left running");
        assert_eq!(state.workers, 0, "a worker was left");
    }

    /// A worker inside a `git status` holds no lock of the picker, so closing
    /// the picker — the click that switches — takes only its few words and
    /// returns while the statuses are still running, then cancels them. The
    /// window never freezes behind them.
    #[test]
    fn closing_the_picker_never_waits_for_a_status() {
        let _alone = crate::testing::alone();
        let id = format!("close-{}", std::process::id());
        slow_picker(&id, 40, 300);
        let watcher = session(&id).unwrap();
        rows_for(&id, "", true, 50);
        // The workers start just after the query returns.
        crate::testing::wait_until(|| watcher.lock().unwrap_or_else(|e| e.into_inner()).statuses > 0);
        {
            let state = watcher.lock().unwrap_or_else(|e| e.into_inner());
            assert!(state.statuses > 0, "no status was running");
        }
        let (waited, ()) = crate::testing::timed(|| Picker::finish(id.clone()));
        crate::testing::expect_within_budget("finish while a status runs", waited, Duration::from_millis(100));
        assert!(session(&id).is_none());
    }
}

/// How recently `key` was chosen: its place in `recent`, most recent first,
/// or `usize::MAX` when it was never chosen.
fn rank(recent: &[String], key: &str) -> usize {
    recent
        .iter()
        .position(|chosen| chosen == key)
        .unwrap_or(usize::MAX)
}

/// A worktree's folder name, as the picker shows it.
fn worktree_name(folder: &str) -> String {
    let trimmed = folder.trim_end_matches('/');
    match Path::new(trimmed).file_name() {
        Some(name) => name.to_string_lossy().into_owned(),
        None if trimmed.is_empty() => folder.to_owned(),
        None => trimmed.to_owned(),
    }
}

/// The time of the last `git fetch`, from the file it writes; 0 without one.
fn fetched_at(folder: &str) -> f64 {
    git::common_dir(folder)
        .and_then(|dir| std::fs::metadata(std::path::Path::new(&dir).join("FETCH_HEAD")).ok())
        .and_then(|meta| meta.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0.0, |since| since.as_millis() as f64)
}

/// The folders agent tools make their worktrees in.
const AGENT_FOLDERS: [&str; 4] = [
    "/.operad-worktrees/",
    "/.claude/worktrees/",
    "/.codex/worktrees/",
    "/.cursor/worktrees/",
];

/// Whether a worktree is one an agent tool made.
fn is_agent_worktree(folder: &str) -> bool {
    let folder = folder.replace('\\', "/");
    AGENT_FOLDERS.iter().any(|tool| folder.contains(tool))
}
