//! The branch and worktree picker's rows: grouping, ordering by where the
//! reader was last, the text each row is fuzzy matched by, and the ranking
//! when the user types. All of it runs here, off the UI thread, so a
//! repository with thousands of refs never loops in QuickJS: `begin` reads the
//! repository once, and `query` returns only the rows the popover draws.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use nsh_core::prelude::*;

use crate::git::{self, GitBranch, GitOverview, GitWorktree};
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
}

/// The repository as the picker first draws it.
#[derive(Clone, Debug, JsObject)]
pub struct PickerListing {
    /// `ok`, `not-repo` or `error`.
    pub state: String,
    pub message: String,
    pub not_repo: bool,
    pub root: String,
    /// The rows the empty search field shows.
    pub rows: Vec<PickerRow>,
    /// The agent worktrees start expanded; a group of more than [`AGENT_SHOWN`]
    /// starts collapsed.
    pub agent_open: bool,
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

    /// Forgets the rows kept for `id`.
    pub fn finish(id: String) {
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
    }
}

struct Session {
    overview: GitOverview,
    recent_worktrees: Vec<String>,
    recent_branches: Vec<String>,
    recent_remotes: Vec<String>,
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn begin(
    id: &str,
    folder: &str,
    recent_worktrees: Vec<String>,
    recent_branches: Vec<String>,
    recent_remotes: Vec<String>,
) -> Result<PickerListing, String> {
    let overview = git::overview(folder)?;
    let agent_open = overview
        .worktrees
        .iter()
        .filter(|w| is_agent_worktree(&w.path))
        .count()
        <= AGENT_SHOWN;
    let listing = PickerListing {
        state: overview.state.clone(),
        message: overview.message.clone(),
        not_repo: overview.state == "not-repo",
        root: overview.root.clone(),
        rows: Vec::new(),
        agent_open,
        branch_total: overview.branches.len() as u32,
        remote_total: overview.remotes.len() as u32,
    };
    let mut session = Session {
        overview,
        recent_worktrees,
        recent_branches,
        recent_remotes,
    };
    // A small repository's worktrees were all read already; a huge one read
    // only the current one, so read the rows the picker draws.
    if session.overview.worktrees.len() > 50 {
        session.fill_displayed_dirty(agent_open);
    }
    let listing = PickerListing {
        rows: session.rows("", agent_open, 0),
        ..listing
    };
    sessions()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.to_owned(), session);
    Ok(listing)
}

fn rows_for(id: &str, query: &str, agent_open: bool, limit: usize) -> Vec<PickerRow> {
    let sessions = sessions().lock().unwrap_or_else(|e| e.into_inner());
    let Some(session) = sessions.get(id) else {
        return Vec::new();
    };
    session.rows(query, agent_open, limit)
}

impl Session {
    fn rows(&self, query: &str, agent_open: bool, limit: usize) -> Vec<PickerRow> {
        if self.overview.state != "ok" {
            return Vec::new();
        }
        let query = query.trim();
        if query.is_empty() {
            self.empty_rows(agent_open)
        } else {
            self.ranked_rows(query, limit)
        }
    }

    /// Worktrees, then branches, then remote branches, at the scale the
    /// popover draws: the current and recent rows first, and one summary row
    /// per group that was cut short. Typing searches every row.
    fn empty_rows(&self, agent_open: bool) -> Vec<PickerRow> {
        let ordered = self.ordered_worktrees();
        let (normal, agent): (Vec<&GitWorktree>, Vec<&GitWorktree>) =
            ordered.into_iter().partition(|w| !is_agent_worktree(&w.path));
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
        rows
    }

    /// The dirty counts of the worktrees the empty picker draws, read only
    /// for those rows: a repository with thousands of agent worktrees does not
    /// run `git status` thousands of times just to open the popover.
    fn fill_displayed_dirty(&mut self, agent_open: bool) {
        let ordered: Vec<(String, bool)> = self
            .ordered_worktrees()
            .into_iter()
            .map(|w| (w.path.clone(), is_agent_worktree(&w.path)))
            .collect();
        let (normal, agent): (Vec<(String, bool)>, Vec<(String, bool)>) =
            ordered.into_iter().partition(|(_, agent)| !*agent);
        let mut shown: Vec<&String> = normal
            .iter()
            .take(WORKTREE_SHOWN)
            .map(|(path, _)| path)
            .collect();
        if agent_open {
            shown.extend(agent.iter().take(AGENT_SHOWN).map(|(path, _)| path));
        }
        for path in shown {
            if let Some(worktree) = self.overview.worktrees.iter_mut().find(|w| &w.path == path) {
                if !worktree.missing && !worktree.bare {
                    worktree.dirty = git::worktree_dirty(&worktree.path);
                }
            }
        }
    }

    /// The best `limit` rows for `query`, best first.
    fn ranked_rows(&self, query: &str, limit: usize) -> Vec<PickerRow> {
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
        quick_open::rank_texts(&texts, query, limit)
            .into_iter()
            .map(|ranked| {
                let mut row = candidates[ranked.index].clone();
                row.positions = ranked.positions;
                row
            })
            .collect()
    }

    fn ordered_worktrees(&self) -> Vec<&GitWorktree> {
        let mut list: Vec<&GitWorktree> = self.overview.worktrees.iter().collect();
        list.sort_by(|a, b| {
            let a_current = git::same_path(&a.path, &self.overview.root);
            let b_current = git::same_path(&b.path, &self.overview.root);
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
            current: git::same_path(&worktree.path, &self.overview.root),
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
        }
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

/// Whether a worktree is one an agent made under `.operad-worktrees`.
fn is_agent_worktree(folder: &str) -> bool {
    folder.replace('\\', "/").contains("/.operad-worktrees/")
}
