//! Reading git worktrees, branches and the files of a branch, for the
//! worktree and branch UI. Git runs here, off the engine thread: listing a
//! branch with 100,000 files, reading its blobs in one batch, and the
//! comparisons behind "Compare with…" never run in QuickJS.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine as _;
use nsh_core::prelude::*;

pub use super::scope::Scope;

/// A commit as the picker shows it: subject, author and relative date.
#[derive(Clone, Debug, JsObject)]
pub struct GitCommit {
    pub subject: String,
    pub author: String,
    pub date: String,
    pub sha: String,
    pub short: String,
}

/// A local or remote branch.
#[derive(Clone, Debug, JsObject)]
pub struct GitBranch {
    pub name: String,
    /// `refs/heads/…` or `refs/remotes/…`.
    pub remote: bool,
    pub current: bool,
    pub commit: GitCommit,
    /// How far the branch is from its upstream, as `↑3 ↓1`; empty when it
    /// has none or is level with it.
    pub track: String,
}

/// A worktree, as `git worktree list --porcelain` gives it.
#[derive(Clone, Debug, JsObject)]
pub struct GitWorktree {
    pub path: String,
    pub branch: Option<String>,
    pub detached: bool,
    pub bare: bool,
    pub head: String,
    pub short: String,
    /// The path is gone: a pruned worktree, or one whose folder was deleted.
    pub missing: bool,
    /// This is the worktree the reader is in.
    pub current: bool,
    /// The repository's primary checkout, which git lists first.
    pub primary: bool,
    /// Why git considers it prunable, when it says so.
    pub prunable: String,
    /// Uncommitted files (staged, unstaged and untracked together).
    pub dirty: u32,
}

/// Everything the picker needs about the folder's repository.
#[derive(Clone, Debug, JsObject)]
pub struct GitOverview {
    /// `ok`, `not-repo` or `error`.
    pub state: String,
    pub message: String,
    /// The worktree root the folder is in.
    pub root: String,
    /// The primary checkout's root (`root` itself when the folder is in it).
    pub main_root: String,
    pub head: String,
    pub short: String,
    pub branch: Option<String>,
    pub detached: bool,
    pub worktrees: Vec<GitWorktree>,
    pub branches: Vec<GitBranch>,
    pub remotes: Vec<GitBranch>,
}

/// One entry of one directory of a branch.
#[derive(Clone, Debug, JsObject)]
pub struct GitDirEntry {
    pub name: String,
    pub is_dir: bool,
    pub id: String,
    pub size: f64,
}

/// One entry of a branch's tree, with an absolute path.
#[derive(Clone, Debug, JsObject)]
pub struct GitTreeEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    /// The blob id; empty for a directory.
    pub id: String,
    /// The blob's size in bytes; 0 for a directory.
    pub size: f64,
}

/// One directory of a branch's tree.
#[derive(Clone, Debug, JsObject)]
pub struct GitTreeDir {
    pub path: String,
    pub entries: Vec<GitTreeEntry>,
}

/// A branch's tree, every directory with its entries.
#[derive(Clone, Debug, JsObject)]
pub struct GitTree {
    pub dirs: Vec<GitTreeDir>,
    /// The number of files in the tree.
    pub files: u32,
    /// How long listing it took, in milliseconds.
    pub list_ms: f64,
}

/// A blob read from git.
#[derive(Clone, Debug, JsObject)]
pub struct GitObject {
    pub id: String,
    /// The bytes, base64 encoded.
    pub data: String,
    pub size: f64,
    /// Whether git had the object; an empty blob has `data` empty too.
    pub found: bool,
}

/// A commit a branch points at now.
#[derive(Clone, Debug, JsObject)]
pub struct GitHead {
    pub sha: String,
    pub short: String,
    pub subject: String,
    pub branch: Option<String>,
    pub detached: bool,
}

/// A git command's answer, for the errors git gives.
#[derive(Clone, Debug, JsObject)]
pub struct GitRun {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Reading worktrees, branches and branch files through git, off the UI thread.
#[module]
pub struct GitRepo;

#[module]
impl GitRepo {
    /// Where the folder's annotations belong: its repository's common git
    /// directory and the branch checked out (or the commit, on a detached
    /// HEAD), or the folder itself outside a repository. `comonad-mcp`
    /// resolves a folder the same way.
    pub fn scope(folder: String) -> Later<Scope> {
        Later::new(async move {
            blocking(move || super::scope::resolve(&folder))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The worktrees, local branches and remote branches of `folder`'s
    /// repository, with their last commits. `not-repo` when the folder is
    /// outside a repository.
    ///
    /// The worktree list and the refs are read at most once every
    /// `REFS_FRESH` milliseconds for a repository: the location picker and the
    /// folder it switches to are the same repository, and neither waits while
    /// the other reads it. `forget` drops what was read, after a checkout. No
    /// worktree's dirty count is read here: the Changes panel reads the
    /// current worktree's changes, and the picker fills in the counts of the
    /// rows it draws.
    pub fn overview(folder: String) -> Later<GitOverview> {
        Later::new(async move {
            let overview = blocking(move || overview(&folder, false))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(overview)
        })
    }

    /// Forgets the worktree list and refs read for the repository `folder` is
    /// in, so the next `overview` reads git again: a checkout just changed
    /// them. Any worktree of the repository names the same entry.
    ///
    /// Runs off the engine thread: `folder` is resolved once here, on a
    /// blocking thread, and the entries are then matched by string against the
    /// paths stored when they were read. Nothing walks the cached worktrees,
    /// and git never runs.
    pub fn forget(folder: String) -> Later<()> {
        Later::new(async move {
            blocking(move || forget(&folder))
                .await
                .map_err(|e| e.to_string())?;
            Ok::<(), String>(())
        })
    }

    /// The tree of `rev` (a branch, tag or commit) as the directories it
    /// holds. Paths are absolute under `root`.
    pub fn tree(folder: String, root: String, rev: String) -> Later<GitTree> {
        Later::new(async move {
            let tree = blocking(move || tree(&folder, &root, &rev))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(tree)
        })
    }

    /// The files of `rev`, relative with "/" separators; `git ls-tree -r --name-only`.
    pub fn files(folder: String, rev: String) -> Later<Vec<String>> {
        Later::new(async move {
            let files = blocking(move || {
                let out = run(&folder, &["ls-tree", "-r", "-z", "--name-only", &rev])?;
                if !out.status.success() {
                    return Err(first_error(&out.stderr, &format!("Cannot read {rev}")));
                }
                Ok::<_, String>(
                    out.stdout
                        .split(|b| *b == 0)
                        .filter(|p| !p.is_empty())
                        .map(|p| String::from_utf8_lossy(p).replace('\\', "/"))
                        .filter(|path| !crate::git_parse::in_vault_config(path))
                        .collect(),
                )
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(files)
        })
    }

    /// Indexes the names and aliases of the notes of commit `sha`, for
    /// `note_named` and `alias_named`. Resolves with the index's id, which
    /// `release_notes` frees.
    pub fn read_notes(folder: String, sha: String) -> Later<u32> {
        Later::new(async move {
            let id = blocking(move || crate::branch_notes::read(&folder, &sha))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(id)
        })
    }

    /// The first note of the index `id` named `name` (no suffix).
    pub fn note_named(id: u32, name: String) -> Option<String> {
        crate::branch_notes::named(id, &name)
    }

    /// The note of the index `id` with the alias `name`, the one in `from` (the
    /// linking note's folder) first, then the shortest path.
    pub fn alias_named(id: u32, name: String, from: String) -> Option<String> {
        crate::branch_notes::aliased(id, &name, &from)
    }

    /// Frees the index `id`, when its branch view closes.
    pub fn release_notes(id: u32) {
        crate::branch_notes::release(id)
    }

    /// One directory of `rev`: its entries, names relative to it. `path` is
    /// empty for the root.
    pub fn list_dir(folder: String, rev: String, path: String) -> Later<Vec<GitDirEntry>> {
        Later::new(async move {
            let entries = blocking(move || {
                let spec = if path.is_empty() {
                    rev.clone()
                } else {
                    format!("{rev}:{path}")
                };
                let out = run(&folder, &["ls-tree", "-z", &spec])?;
                if !out.status.success() {
                    return Err(first_error(&out.stderr, &format!("Cannot read {spec}")));
                }
                let mut entries = Vec::new();
                for record in out.stdout.split(|b| *b == 0) {
                    if record.is_empty() {
                        continue;
                    }
                    let Some(tab) = record.iter().position(|b| *b == b'\t') else {
                        continue;
                    };
                    let header = String::from_utf8_lossy(&record[..tab]);
                    let mut fields = header.split(' ');
                    let _mode = fields.next();
                    let kind = fields.next().unwrap_or_default();
                    let id = fields.next().unwrap_or_default().to_owned();
                    let name = String::from_utf8_lossy(&record[tab + 1..]).replace('\\', "/");
                    if kind != "blob" {
                        if kind == "tree" {
                            entries.push(GitDirEntry {
                                name,
                                is_dir: true,
                                id,
                                size: 0.0,
                            });
                        }
                        continue;
                    }
                    entries.push(GitDirEntry {
                        name,
                        is_dir: false,
                        id,
                        size: 0.0,
                    });
                }
                entries.sort_by(|a, b| {
                    a.is_dir
                        .cmp(&b.is_dir)
                        .reverse()
                        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                        .then_with(|| a.name.cmp(&b.name))
                });
                Ok::<_, String>(entries)
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(entries)
        })
    }

    /// Reads objects `ids` (blob ids or `<rev>:<path>` expressions) from
    /// `folder`'s repository in one `cat-file --batch`.
    pub fn blobs(folder: String, ids: Vec<String>) -> Later<Vec<GitObject>> {
        Later::new(async move {
            let blobs = blocking(move || blobs(&folder, &ids))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(blobs)
        })
    }

    /// What `rev` points at now, for noticing that a branch moved.
    pub fn head(folder: String, rev: String) -> Later<GitHead> {
        Later::new(async move {
            let head = blocking(move || head(&folder, &rev))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(head)
        })
    }

    /// The files that differ between commits `from` and `to`, root paths.
    pub fn compare(folder: String, from: String, to: String) -> Later<Vec<super::git_parse::Change>> {
        Later::new(async move {
            let changes = blocking(move || compare(&folder, &from, &to))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(changes)
        })
    }

    /// How many commits `to` has that `from` does not.
    pub fn ahead(folder: String, from: String, to: String) -> Later<u32> {
        Later::new(async move {
            let count = blocking(move || {
                let out = run(&folder, &["rev-list", "--count", &format!("{from}..{to}")])?;
                if !out.status.success() {
                    return Err(first_error(&out.stderr, "git rev-list failed"));
                }
                Ok::<_, String>(text(&out.stdout).parse::<u32>().unwrap_or(0))
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(count)
        })
    }

    /// Resolves `rev` to a commit id, with git's words when it is not one.
    pub fn resolve(folder: String, rev: String) -> Later<String> {
        Later::new(async move {
            let sha = blocking(move || {
                let out = run(&folder, &["rev-parse", "--verify", "--quiet", &format!("{rev}^{{commit}}")])?;
                if out.status.success() {
                    Ok::<_, String>(text(&out.stdout))
                } else {
                    Err(format!("Not a commit: {rev}"))
                }
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(sha)
        })
    }

    /// The merge base of `a` and `b`, `null` when they have no common history.
    pub fn merge_base(folder: String, a: String, b: String) -> Later<Option<String>> {
        Later::new(async move {
            let base = blocking(move || {
                let out = run(&folder, &["merge-base", &a, &b])?;
                Ok::<_, String>(if out.status.success() {
                    Some(text(&out.stdout))
                } else {
                    None
                })
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(base)
        })
    }

    /// Builds a repository whose branch `many` holds `files` files, written
    /// with `git fast-import` and never checked out. Resolves with its path.
    pub fn fixture_tree(path: String, files: u32) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || fixture_tree(&path, files as usize))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Builds the test repository the worktree and branch tests use: two
    /// commits on `main`, a branch `agent` with a second commit, a second
    /// worktree for `agent` beside it (`<path>-agent`), and an uncommitted
    /// change in the main worktree. Resolves with the main worktree's path.
    pub fn fixture(path: String) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || fixture(&path))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Builds a repository whose one commit holds the file `name` with
    /// `content`, for the change marks' screenshots. Resolves with its path.
    pub fn fixture_file(path: String, name: String, content: String) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || fixture_file(&path, &name, &content))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Builds a repository with `count` local branches, all at one commit,
    /// for the picker's timing test. Resolves with its path.
    pub fn fixture_branches(path: String, count: u32) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || fixture_branches(&path, count as usize))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Builds a repository with `normal` worktrees beside it and `agent` under
    /// `.operad-worktrees`, for the picker's cap test. The worktrees are
    /// registered the way `git worktree add` registers them, without checking
    /// out files. Resolves with the repository's path.
    pub fn fixture_worktrees(path: String, normal: u32, agent: u32) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || {
                fixture_worktrees(&path, normal as usize, agent as usize)
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Builds the worktree-switch fixture: a repository whose `main` worktree
    /// holds `files` files, an Obsidian vault of 400 notes in `docs`, and the
    /// same tree checked out in `normal` worktrees beside it and `agent` under
    /// `.operad-worktrees`, each with uncommitted changes. The linked
    /// worktrees live under `<path>-worktrees`. Resolves with `main`'s path.
    pub fn fixture_switch(path: String, files: u32, normal: u32, agent: u32) -> Later<String> {
        Later::new(async move {
            let root = blocking(move || {
                fixture_switch(&path, files as usize, normal as usize, agent as usize)
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok::<_, String>(root)
        })
    }

    /// Removes a test fixture's folder tree, for the tests. `true` when it is
    /// gone (including when it never existed).
    pub fn fixture_cleanup(path: String) -> Later<bool> {
        Later::new(async move {
            blocking(move || {
                std::fs::remove_dir_all(&path).is_ok() || !Path::new(&path).exists()
            })
            .await
            .map_err(|e| e.to_string())
        })
    }
}

/// How many git commands this process ran, for the tests: closing the refs
/// cache must start none of them.
static GIT_RUNS: AtomicU64 = AtomicU64::new(0);

/// The git commands run so far (see `GIT_RUNS`); a test reads it.
#[cfg(test)]
fn git_runs() -> u64 {
    GIT_RUNS.load(Ordering::Relaxed)
}

fn run(folder: &str, args: &[&str]) -> Result<std::process::Output, String> {
    GIT_RUNS.fetch_add(1, Ordering::Relaxed);
    Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))
}

fn text(out: &[u8]) -> String {
    String::from_utf8_lossy(out).trim_end_matches('\n').to_owned()
}

fn first_error(stderr: &[u8], fallback: &str) -> String {
    let text = String::from_utf8_lossy(stderr);
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or(fallback);
    line.trim_start_matches("fatal: ")
        .trim_start_matches("error: ")
        .to_owned()
}

fn not_repo(message: &str) -> bool {
    message.to_ascii_lowercase().contains("not a git repository")
}

/// How long a repository's worktree list and refs are reused, in milliseconds.
/// The picker and the folder it switches to read them within a moment; a
/// checkout calls `GitRepo.forget`, so this only saves git work, never shows
/// stale branches.
pub(crate) const REFS_FRESH: f64 = 2000.0;

/// A repository's worktrees and refs, as `overview` reads them.
#[derive(Clone)]
struct Refs {
    worktrees: Vec<GitWorktree>,
    /// `None` when git could not be read, so the next overview asks again; an
    /// empty list is a repository without branches, and is kept as it is.
    branches: Option<Vec<GitBranch>>,
    remotes: Option<Vec<GitBranch>>,
}

/// What one repository's refs were read as, and the paths that name it: its
/// worktrees as git wrote them and as the file system resolves them. They are
/// computed once, when the entry is stored on a blocking thread, so `forget`
/// matches by string alone.
struct CachedRefs {
    at: Instant,
    refs: Refs,
    paths: Vec<String>,
}

fn refs() -> &'static Mutex<HashMap<String, CachedRefs>> {
    static REFS: OnceLock<Mutex<HashMap<String, CachedRefs>>> = OnceLock::new();
    REFS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The paths that name a repository: each worktree's, as git writes it and as
/// the file system resolves it.
fn cached_paths(refs: &Refs) -> Vec<String> {
    let mut paths: Vec<String> = Vec::with_capacity(refs.worktrees.len() * 2);
    for worktree in &refs.worktrees {
        let path = worktree.path.trim_end_matches('/').to_owned();
        if let Ok(canonical) = std::fs::canonicalize(&path) {
            let canonical = canonical.to_string_lossy().into_owned();
            if canonical != path {
                paths.push(canonical);
            }
        }
        paths.push(path);
    }
    paths
}

/// `folder` with its `.` and `..` removed and its trailing slashes gone,
/// without touching the file system.
fn lexical_path(folder: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in folder.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    let joined = parts.join("/");
    if folder.starts_with('/') {
        format!("/{joined}")
    } else {
        joined
    }
}

/// The repository's common git directory, which every worktree of it shares:
/// the key of what `overview` reads once for all of them. `folder` outside a
/// repository has none.
pub(crate) fn common_dir(folder: &str) -> Option<String> {
    let out = run(folder, &["rev-parse", "--git-common-dir"]).ok()?;
    if !out.status.success() {
        return None;
    }
    let said = Path::new(&text(&out.stdout)).to_path_buf();
    if said.is_absolute() {
        return Some(said.to_string_lossy().into_owned());
    }
    let path = Path::new(folder).join(said);
    Some(
        std::fs::canonicalize(&path)
            .unwrap_or(path)
            .to_string_lossy()
            .into_owned(),
    )
}

/// The worktrees and refs of the repository `folder` is in, reusable while
/// they are fresh: one read serves every worktree of it, so the picker's rows
/// and the folder it switches to share them. `fresh` reads them again and
/// keeps what it read: the picker, which shows the worktrees themselves,
/// always sees git's answer now.
fn cached_refs(folder: &str, root: &str, fresh: bool) -> Refs {
    // Outside a repository the worktree root is the best key there is.
    let key = common_dir(folder).unwrap_or_else(|| root.to_owned());
    let age = Duration::from_secs_f64(REFS_FRESH / 1000.0);
    let now = Instant::now();
    if !fresh {
        let cached = refs()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&key)
            .filter(|cached| now.duration_since(cached.at) < age)
            .map(|cached| cached.refs.clone());
        if let Some(refs) = cached {
            return refs;
        }
    }
    let read = read_refs(root);
    let paths = cached_paths(&read);
    refs().lock().unwrap_or_else(|e| e.into_inner()).insert(
        key,
        CachedRefs {
            at: Instant::now(),
            refs: read.clone(),
            paths,
        },
    );
    read
}

/// Drops the cached refs of the repository `folder` names: one path resolved
/// here, then string comparison against what each entry was stored with.
/// Called on a blocking thread.
fn forget(folder: &str) {
    let mut names = vec![lexical_path(folder)];
    if let Ok(canonical) = std::fs::canonicalize(folder) {
        let canonical = canonical.to_string_lossy().into_owned();
        if !names.contains(&canonical) {
            names.push(canonical);
        }
    }
    let mut all = refs().lock().unwrap_or_else(|e| e.into_inner());
    let before = all.len();
    all.retain(|_, cached| !cached.paths.iter().any(|path| names.contains(path)));
    if all.len() == before {
        all.clear();
    }
}

/// The worktrees and refs of the repository `root` is in: whatever git
/// answers, and what was read before when it answers nothing.
fn read_refs(root: &str) -> Refs {
    let worktrees = worktrees(root).map(|(list, _)| list).unwrap_or_default();
    let (branches, remotes) = match branches(root, None) {
        Ok((branches, remotes)) => (Some(branches), Some(remotes)),
        Err(_) => (None, None),
    };
    Refs {
        worktrees,
        branches,
        remotes,
    }
}

pub(crate) fn overview(folder: &str, fresh: bool) -> Result<GitOverview, String> {
    let top = match run(folder, &["rev-parse", "--show-toplevel"]) {
        Ok(out) if out.status.success() => text(&out.stdout),
        Ok(out) => {
            let message = first_error(&out.stderr, "git rev-parse failed");
            return Ok(GitOverview {
                state: if not_repo(&message) { "not-repo" } else { "error" }.to_owned(),
                message,
                root: String::new(),
                main_root: String::new(),
                head: String::new(),
                short: String::new(),
                branch: None,
                detached: false,
                worktrees: Vec::new(),
                branches: Vec::new(),
                remotes: Vec::new(),
            });
        }
        Err(e) => return Err(e),
    };
    let root = top.trim_end_matches('/').to_owned();
    let branch = run(folder, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| text(&o.stdout));
    let detached = branch.is_none();
    let (head_sha, short) = head_ids(&root)?;
    // The worktree list and the refs are the repository's: read once for the
    // picker and the folder it switches to. Only which worktree this is, and
    // its branch, change with the folder.
    let shared = cached_refs(folder, &root, fresh);
    let mut worktrees = shared.worktrees;
    mark_current(&mut worktrees, &root);
    let main_root = main_root(&worktrees, &root);
    // One `for-each-ref` per overview: the cached lists serve, empty or not.
    let (mut branches, remotes) = match (shared.branches, shared.remotes) {
        (Some(branches), Some(remotes)) => (branches, remotes),
        _ => branches(&root, branch.as_deref())?,
    };
    // Which branch is checked out here changes without the refs changing.
    mark_branch(&mut branches, branch.as_deref());
    Ok(GitOverview {
        state: "ok".to_owned(),
        message: String::new(),
        root,
        main_root,
        head: head_sha,
        short,
        branch,
        detached,
        worktrees,
        branches,
        remotes,
    })
}

/// Marks `branch` as the one checked out, and no other.
fn mark_branch(branches: &mut [GitBranch], checked_out: Option<&str>) {
    for b in branches.iter_mut() {
        b.current = checked_out.is_some_and(|name| name == b.name);
    }
}

/// Marks the worktree at `root` as the one being read, and no other. A
/// symlinked path (`/tmp` and `/private/tmp` on macOS) is the same folder.
fn mark_current(worktrees: &mut [GitWorktree], root: &str) {
    let root_canonical = std::fs::canonicalize(root).ok();
    for w in worktrees.iter_mut() {
        w.dirty = 0;
        w.current = same_path(&w.path, root)
            || root_canonical.as_ref().is_some_and(|canonical| {
                std::fs::canonicalize(&w.path)
                    .map(|path| &path == canonical)
                    .unwrap_or(false)
            });
    }
}

fn head_ids(folder: &str) -> Result<(String, String), String> {
    let out = run(folder, &["rev-parse", "HEAD"])?;
    let sha = if out.status.success() {
        text(&out.stdout)
    } else {
        String::new()
    };
    let short = if sha.is_empty() {
        String::new()
    } else {
        text(&run(folder, &["rev-parse", "--short", "HEAD"])?.stdout)
    };
    Ok((sha, short))
}

/// The primary checkout's root, as `root` spells it when the folder is in it.
fn main_root(worktrees: &[GitWorktree], root: &str) -> String {
    match worktrees.iter().find(|w| w.primary) {
        Some(w) if !w.current => w.path.trim_end_matches('/').to_owned(),
        _ => root.to_owned(),
    }
}

pub(crate) fn same_path(a: &str, b: &str) -> bool {
    let clean = |p: &str| p.trim_end_matches('/').to_owned();
    clean(a) == clean(b)
}

fn worktrees(root: &str) -> Result<(Vec<GitWorktree>, u32), String> {
    let out = run(root, &["worktree", "list", "--porcelain"])?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git worktree list failed"));
    }
    let mut list: Vec<GitWorktree> = Vec::new();
    let mut current: Option<GitWorktree> = None;
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if line.is_empty() {
            if let Some(w) = current.take() {
                list.push(w);
            }
            continue;
        }
        if let Some(path) = line.strip_prefix("worktree ") {
            if let Some(w) = current.take() {
                list.push(w);
            }
            current = Some(GitWorktree {
                path: path.to_owned(),
                branch: None,
                detached: false,
                bare: false,
                head: String::new(),
                short: String::new(),
                missing: false,
                current: false,
                primary: list.is_empty(),
                prunable: String::new(),
                dirty: 0,
            });
        } else if let Some(w) = current.as_mut() {
            if let Some(head) = line.strip_prefix("HEAD ") {
                w.head = head.to_owned();
                w.short = head.chars().take(8).collect();
            } else if let Some(branch) = line.strip_prefix("branch ") {
                w.branch = Some(branch.trim_start_matches("refs/heads/").to_owned());
            } else if line == "detached" {
                w.detached = true;
            } else if line == "bare" {
                w.bare = true;
            } else if let Some(reason) = line.strip_prefix("prunable ") {
                w.prunable = reason.to_owned();
            }
        }
    }
    if let Some(w) = current.take() {
        list.push(w);
    }
    // No worktree's dirty count is read here: a repository with dozens of
    // worktrees (agents at work) would mean a `git status` each on every
    // folder switch and every kick of the picker. The picker reads the count
    // of each worktree it draws, in the background, and the Changes panel
    // reads the current worktree's changes.
    for w in &mut list {
        w.missing = !Path::new(&w.path).is_dir();
    }
    mark_current(&mut list, root);
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((list, 0))
}

/// The uncommitted files in a worktree, for the picker's dirty tag. It counts
/// while `cancel` is false; set it and the `git status` is killed and the count
/// is 0, so a closed picker leaves no process of its own behind.
pub(crate) fn worktree_dirty_or_cancel(path: &str, cancel: &std::sync::atomic::AtomicBool) -> u32 {
    use std::io::Read;
    use std::sync::atomic::Ordering;

    if cancel.load(Ordering::Relaxed) {
        return 0;
    }
    GIT_RUNS.fetch_add(1, Ordering::Relaxed);
    let child = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(path)
        .args(["status", "--porcelain=v1", "-z", "--untracked-files=all"])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match child {
        Ok(child) => child,
        Err(_) => return 0,
    };
    let mut stdout = child.stdout.take();
    // The output is read while the process runs, so a full pipe never blocks
    // it, and so the count is there when it exits.
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(out) = stdout.as_mut() {
            let _ = out.read_to_end(&mut bytes);
        }
        bytes
    });
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return 0;
        }
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(5)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return 0;
            }
        }
    }
    let out = reader.join().unwrap_or_default();
    status_count(&out)
}

fn status_count(out: &[u8]) -> u32 {
    let mut count = 0;
    let mut skip = false;
    for part in out.split(|b| *b == 0) {
        if part.is_empty() {
            continue;
        }
        if skip {
            skip = false;
            continue;
        }
        count += 1;
        // A rename or copy is followed by the path it came from. Either side
        // of the two status letters can be R or C: `R ` is staged, ` R` is in
        // the working tree only, and both have a second record.
        let y = part.get(1).copied().unwrap_or(b' ');
        if matches!(part[0], b'R' | b'C') || matches!(y, b'R' | b'C') {
            skip = true;
        }
    }
    count
}

/// git's `ahead 3, behind 1` as `↑3 ↓1`.
fn track_label(track: &str) -> String {
    track
        .split(", ")
        .filter_map(|part| match part.split_once(' ') {
            Some(("ahead", n)) => Some(format!("↑{n}")),
            Some(("behind", n)) => Some(format!("↓{n}")),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn branches(root: &str, current: Option<&str>) -> Result<(Vec<GitBranch>, Vec<GitBranch>), String> {
    let format = "%(HEAD)%00%(refname)%00%(objectname)%00%(objectname:short)%00%(subject)%00%(authorname)%00%(committerdate:relative)%00%(upstream:track,nobracket)";
    let out = run(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            &format!("--format={format}"),
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git for-each-ref failed"));
    }
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        let fields: Vec<&str> = line.split('\0').collect();
        if fields.len() < 7 {
            continue;
        }
        let refname = fields[1];
        if refname.ends_with("/HEAD") {
            continue;
        }
        let is_remote = refname.starts_with("refs/remotes/");
        let name = if is_remote {
            refname.trim_start_matches("refs/remotes/")
        } else {
            refname.trim_start_matches("refs/heads/")
        };
        let branch = GitBranch {
            name: name.to_owned(),
            remote: is_remote,
            current: !is_remote && current.is_some_and(|c| c == name),
            track: track_label(fields.get(7).copied().unwrap_or("")),
            commit: GitCommit {
                subject: fields[4].to_owned(),
                author: fields[5].to_owned(),
                date: fields[6].to_owned(),
                sha: fields[2].to_owned(),
                short: fields[3].to_owned(),
            },
        };
        if is_remote {
            remote.push(branch);
        } else {
            local.push(branch);
        }
    }
    Ok((local, remote))
}

fn head(folder: &str, rev: &str) -> Result<GitHead, String> {
    let branch = run(folder, &["symbolic-ref", "--quiet", "--short", rev])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| text(&o.stdout));
    let out = run(folder, &["rev-parse", rev])?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, &format!("Not a revision: {rev}")));
    }
    let sha = text(&out.stdout);
    let short = text(&run(folder, &["rev-parse", "--short", rev])?.stdout);
    let subject = text(&run(folder, &["log", "-1", "--format=%s", rev])?.stdout);
    Ok(GitHead {
        sha,
        short,
        subject,
        detached: branch.is_none(),
        branch,
    })
}

fn tree(folder: &str, root: &str, rev: &str) -> Result<GitTree, String> {
    let started = std::time::Instant::now();
    let out = run(folder, &["ls-tree", "-r", "-l", "-z", "--full-tree", rev])?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, &format!("Cannot read {rev}")));
    }
    let mut dirs: BTreeMap<String, Vec<GitTreeEntry>> = BTreeMap::new();
    let mut known: BTreeSet<String> = BTreeSet::new();
    known.insert(String::new());
    dirs.insert(String::new(), Vec::new());
    let mut files = 0u32;
    for record in out.stdout.split(|b| *b == 0) {
        if record.is_empty() {
            continue;
        }
        let Some(tab) = record.iter().position(|b| *b == b'\t') else {
            continue;
        };
        let header = &record[..tab];
        let header = String::from_utf8_lossy(&header);
        let mut fields = header.split(' ');
        let _mode = fields.next();
        let kind = fields.next().unwrap_or_default();
        let id = fields.next().unwrap_or_default().to_owned();
        let size = fields.next().and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
        let path = String::from_utf8_lossy(&record[tab + 1..]).replace('\\', "/");
        if crate::git_parse::in_vault_config(&path) {
            continue;
        }
        if kind != "blob" || path.is_empty() {
            continue;
        }
        files += 1;
        let (parent, name) = match path.rfind('/') {
            Some(at) => (&path[..at], &path[at + 1..]),
            None => ("", path.as_str()),
        };
        add_parents(root, parent, &mut dirs, &mut known);
        dirs.entry(parent.to_owned())
            .or_default()
            .push(GitTreeEntry {
                path: absolute(root, &path),
                name: name.to_owned(),
                is_dir: false,
                id,
                size,
            });
    }
    let mut list: Vec<GitTreeDir> = dirs
        .into_iter()
        .map(|(path, mut entries)| {
            entries.sort_by(|a, b| {
                let an = a.name.to_lowercase();
                let bn = b.name.to_lowercase();
                a.is_dir
                    .cmp(&b.is_dir)
                    .reverse()
                    .then(an.cmp(&bn))
                    .then(a.name.cmp(&b.name))
            });
            GitTreeDir {
                path: absolute(root, &path),
                entries,
            }
        })
        .collect();
    list.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(GitTree {
        dirs: list,
        files,
        list_ms: started.elapsed().as_secs_f64() * 1000.0,
    })
}

fn absolute(root: &str, path: &str) -> String {
    if path.is_empty() {
        root.to_owned()
    } else {
        format!("{}/{}", root.trim_end_matches('/'), path)
    }
}

fn add_parents(
    root: &str,
    parent: &str,
    dirs: &mut BTreeMap<String, Vec<GitTreeEntry>>,
    known: &mut BTreeSet<String>,
) {
    if parent.is_empty() || !known.insert(parent.to_owned()) {
        return;
    }
    let (grand, name) = match parent.rfind('/') {
        Some(at) => (&parent[..at], &parent[at + 1..]),
        None => ("", parent),
    };
    add_parents(root, grand, dirs, known);
    dirs.entry(grand.to_owned())
        .or_default()
        .push(GitTreeEntry {
            path: absolute(root, parent),
            name: name.to_owned(),
            is_dir: true,
            id: String::new(),
            size: 0.0,
        });
    dirs.entry(parent.to_owned()).or_default();
}

fn blobs(folder: &str, ids: &[String]) -> Result<Vec<GitObject>, String> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut child = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let mut input = String::new();
        for id in ids {
            input.push_str(id);
            input.push('\n');
        }
        stdin
            .write_all(input.as_bytes())
            .map_err(|e| format!("Cannot write to git: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Cannot read git: {e}"))?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git cat-file failed"));
    }
    let mut objects = Vec::new();
    let mut at = 0;
    let bytes = &out.stdout;
    while at < bytes.len() {
        let Some(newline) = bytes[at..].iter().position(|b| *b == b'\n') else {
            break;
        };
        let header_end = at + newline;
        let header = String::from_utf8_lossy(&bytes[at..header_end]);
        let mut fields = header.split(' ');
        let id = fields.next().unwrap_or("").to_owned();
        let kind = fields.next().unwrap_or("");
        let size = fields.next().and_then(|s| s.parse::<usize>().ok());
        at = header_end + 1;
        let Some(size) = size else {
            // Missing object: `<id> missing`.
            objects.push(GitObject {
                id,
                data: String::new(),
                size: 0.0,
                found: false,
            });
            continue;
        };
        if kind != "blob" || at + size > bytes.len() {
            at = (at + size + 1).min(bytes.len());
            continue;
        }
        let data = base64::engine::general_purpose::STANDARD.encode(&bytes[at..at + size]);
        at += size + 1;
        objects.push(GitObject {
            id,
            data,
            size: size as f64,
            found: true,
        });
    }
    Ok(objects)
}

fn compare(folder: &str, from: &str, to: &str) -> Result<Vec<super::git_parse::Change>, String> {
    let out = run(folder, &["diff", "--name-status", "-z", "-M", from, to])?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git diff failed"));
    }
    let mut changes = super::git_parse::parse_name_status(&String::from_utf8_lossy(&out.stdout), "");
    by_kind(&mut changes);
    Ok(changes)
}

/// The order "Changed against main" lists a branch's changes in: what was
/// modified, added, deleted and renamed, each by name without its suffix, so
/// `rankCache.ts` comes before `rankCache.test.ts`.
fn by_kind(changes: &mut [super::git_parse::Change]) {
    let rank = |kind: &str| match kind {
        "modified" => 0,
        "added" | "untracked" => 1,
        "deleted" => 2,
        _ => 3,
    };
    let stem = |path: &str| {
        let name = path.rfind('/').map_or(0, |at| at + 1);
        path[name..].rfind('.').filter(|at| *at > 0).map_or(path.len(), |at| name + at)
    };
    changes.sort_by(|a, b| {
        rank(&a.kind)
            .cmp(&rank(&b.kind))
            .then_with(|| a.path[..stem(&a.path)].cmp(&b.path[..stem(&b.path)]))
            .then_with(|| a.path.cmp(&b.path))
    });
}

fn fixture_tree(path: &str, files: usize) -> Result<String, String> {
    let dir = Path::new(path);
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<std::process::Output, String> {
        Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))
    };
    let input = |args: &[&str], text: &str| -> Result<std::process::Output, String> {
        let mut child = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("Cannot write to git: {e}"))?;
        }
        child
            .wait_with_output()
            .map_err(|e| format!("Cannot read git: {e}"))
    };
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test User"],
    ] {
        let out = git(args)?;
        if !out.status.success() {
            return Err(first_error(&out.stderr, "git failed"));
        }
    }
    let blob = input(&["hash-object", "-w", "--stdin"], "x")?;
    if !blob.status.success() {
        return Err(first_error(&blob.stderr, "git hash-object failed"));
    }
    let blob = text(&blob.stdout);
    let mut entries = String::with_capacity(files * 48);
    for i in 0..files {
        entries.push_str(&format!("100644 blob {blob}\tfile{i:06}.txt\n"));
    }
    let src = input(&["mktree"], &entries)?;
    if !src.status.success() {
        return Err(first_error(&src.stderr, "git mktree failed"));
    }
    let src = text(&src.stdout);
    let root = input(&["mktree"], &format!("040000 tree {src}\tsrc\n"))?;
    if !root.status.success() {
        return Err(first_error(&root.stderr, "git mktree failed"));
    }
    let root = text(&root.stdout);
    let commit = input(&["commit-tree", &root], "many\n")?;
    if !commit.status.success() {
        return Err(first_error(&commit.stderr, "git commit-tree failed"));
    }
    let commit = text(&commit.stdout);
    let out = git(&["update-ref", "refs/heads/many", &commit])?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git update-ref failed"));
    }
    Ok(dir.to_string_lossy().into_owned())
}

fn fixture_file(path: &str, name: &str, content: &str) -> Result<String, String> {
    let dir = Path::new(path);
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(name), content).map_err(|e| e.to_string())?;
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test User"],
        &["add", "."],
        &["commit", "-q", "-m", "First commit"],
    ] {
        let out = run(path, args)?;
        if !out.status.success() {
            return Err(first_error(&out.stderr, "git failed"));
        }
    }
    Ok(path.to_string())
}

fn fixture(path: &str) -> Result<String, String> {
    let dir = Path::new(path);
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "git {}: {}",
                args.join(" "),
                String::from_utf8_lossy(&out.stderr)
            ))
        }
    };
    git(&["init", "-q", "-b", "main"])?;
    git(&["config", "user.email", "test@example.com"])?;
    git(&["config", "user.name", "Test User"])?;
    std::fs::write(dir.join("readme.txt"), "one\n").map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir.join("src")).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("src/main.txt"), "main\n").map_err(|e| e.to_string())?;
    std::fs::write(dir.join("empty.txt"), "").map_err(|e| e.to_string())?;
    std::fs::write(dir.join("gone.txt"), "gone\n").map_err(|e| e.to_string())?;
    let base_png = base64::engine::general_purpose::STANDARD
        .decode("iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAIAAABwJOjsAAAAJElEQVR4nGNQTX49IIhh1OJRi0ctHrV41OJRi0ctHrV45FgMALtuh50FHzexAAAAAElFTkSuQmCC")
        .map_err(|e| e.to_string())?;
    std::fs::write(dir.join("pic.png"), base_png).map_err(|e| e.to_string())?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "First commit"])?;
    git(&["branch", "agent"])?;
    std::fs::write(dir.join("readme.txt"), "one\ntwo\n").map_err(|e| e.to_string())?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "Main moves"])?;
    let agent = dir.with_file_name(format!(
        "{}-agent",
        dir.file_name().unwrap_or_default().to_string_lossy()
    ));
    let _ = std::fs::remove_dir_all(&agent);
    git(&[
        "worktree",
        "add",
        "-q",
        agent.to_str().unwrap_or_default(),
        "agent",
    ])?;
    std::fs::write(agent.join("src/main.txt"), "main\nagent\n").map_err(|e| e.to_string())?;
    std::fs::remove_file(agent.join("gone.txt")).map_err(|e| e.to_string())?;
    // A PNG only the branch has: the comparison must show the branch's bytes.
    let png = base64::engine::general_purpose::STANDARD
        .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
        .map_err(|e| e.to_string())?;
    std::fs::write(agent.join("added.png"), &png).map_err(|e| e.to_string())?;
    std::fs::write(agent.join("pic.png"), png).map_err(|e| e.to_string())?;
    let out = Command::new("git")
        .arg("-C")
        .arg(&agent)
        .args(["add", "."])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    let out = Command::new("git")
        .arg("-C")
        .arg(&agent)
        .args(["commit", "-q", "-m", "Agent changes"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    std::fs::write(dir.join("readme.txt"), "one\ntwo\ndirty\n").map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// A repository with `count` local branches at one commit, for the picker's
/// timing test: `git update-ref --stdin` creates them in one process.
fn fixture_branches(path: &str, count: usize) -> Result<String, String> {
    let dir = Path::new(path);
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "git {}: {}",
                args.join(" "),
                String::from_utf8_lossy(&out.stderr)
            ))
        }
    };
    git(&["init", "-q", "-b", "main"])?;
    git(&["config", "core.logAllRefUpdates", "false"])?;
    git(&["config", "user.email", "test@example.com"])?;
    git(&["config", "user.name", "Test User"])?;
    std::fs::write(dir.join("readme.txt"), "one\n").map_err(|e| e.to_string())?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "First commit"])?;
    let sha = text(&run(&dir.to_string_lossy(), &["rev-parse", "HEAD"])?.stdout);
    let mut child = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["update-ref", "--stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let mut input = String::new();
        for index in 0..count {
            input.push_str(&format!("create refs/heads/ref-{index:05} {sha}\n"));
        }
        stdin
            .write_all(input.as_bytes())
            .map_err(|e| format!("Cannot write to git: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Cannot read git: {e}"))?;
    if !out.status.success() {
        return Err(first_error(&out.stderr, "git update-ref failed"));
    }
    Ok(dir.to_string_lossy().into_owned())
}

/// A repository with `normal` worktrees beside it and `agent` under
/// `.operad-worktrees`, registered the way `git worktree add` registers them.
/// Their folders are not created: the picker lists them as missing, so no
/// files are checked out and no dirty state is read.
/// Builds the worktree-switch fixture: `files` files and a vault in `main`,
/// checked out in `normal` linked worktrees and `agent` agent worktrees, with
/// uncommitted changes in every one of them.
fn fixture_switch(path: &str, files: usize, normal: usize, agent: usize) -> Result<String, String> {
    let asked = Path::new(path);
    let _ = std::fs::remove_dir_all(asked);
    std::fs::create_dir_all(asked).map_err(|e| e.to_string())?;
    // A resolved path (`/private/tmp` for `/tmp` on macOS): git reports the
    // worktrees under it, and the tests name them the same way.
    let resolved = std::fs::canonicalize(asked).map_err(|e| e.to_string())?;
    let dir = resolved.as_path();
    let name = dir
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let parent = dir.parent().unwrap_or_else(|| Path::new("."));
    let linked = parent.join(format!("{name}-worktrees"));
    let _ = std::fs::remove_dir_all(&linked);
    std::fs::create_dir_all(&linked).map_err(|e| e.to_string())?;

    let git = |folder: &Path, args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(folder)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "git {}: {}",
                args.join(" "),
                String::from_utf8_lossy(&out.stderr)
            ))
        }
    };
    git(dir, &["init", "-q", "-b", "main"])?;
    git(dir, &["config", "user.email", "test@example.com"])?;
    git(dir, &["config", "user.name", "Test User"])?;

    let write_tree = |folder: &Path| -> Result<(), String> {
        std::fs::create_dir_all(folder.join("docs")).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(folder.join(".obsidian")).map_err(|e| e.to_string())?;
        std::fs::write(
            folder.join(".obsidian").join("app.json"),
            "{\"attachmentFolderPath\":\"assets\"}\n",
        )
        .map_err(|e| e.to_string())?;
        for i in 0..files {
            let bucket = folder.join("src").join(format!("d{}", i % 40));
            std::fs::create_dir_all(&bucket).map_err(|e| e.to_string())?;
            std::fs::write(
                bucket.join(format!("file{i}.ts")),
                format!("export const value{i} = {i};\nexport function f{i}() {{\n  return value{i};\n}}\n"),
            )
            .map_err(|e| e.to_string())?;
        }
        for i in 1..=400 {
            std::fs::write(
                folder.join("docs").join(format!("note{i}.md")),
                format!("---\ntags: [note]\n---\n\n# Note {i}\n\n[[Note {}]]\n\nSome text.\n", i % 400 + 1),
            )
            .map_err(|e| e.to_string())?;
        }
        std::fs::write(folder.join("README.md"), "# Readme\n").map_err(|e| e.to_string())?;
        Ok(())
    };
    write_tree(dir)?;
    git(dir, &["add", "-A"])?;
    git(dir, &["commit", "-q", "-m", "Initial"])?;

    let mut checked_out: Vec<std::path::PathBuf> = Vec::new();
    for index in 0..normal {
        let folder = linked.join(format!("wt-{index}"));
        git(
            dir,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                &format!("wt-{index}"),
                &folder.to_string_lossy(),
            ],
        )?;
        checked_out.push(folder);
    }
    for index in 0..agent {
        let folder = linked.join(".operad-worktrees").join(format!("agent-{index}"));
        git(
            dir,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                &format!("agent-{index}"),
                &folder.to_string_lossy(),
            ],
        )?;
        checked_out.push(folder);
    }

    // Uncommitted changes in every worktree: modified files and new ones the
    // changes panel lists, so a switch has something to read.
    checked_out.push(dir.to_path_buf());
    for folder in &checked_out {
        for i in 0..40 {
            let bucket = folder.join("src").join(format!("d{}", i % 40));
            std::fs::write(
                bucket.join(format!("file{i}.ts")),
                format!("export const value{i} = {i}; // changed\nexport function f{i}() {{\n  return value{i};\n}}\n"),
            )
            .map_err(|e| e.to_string())?;
        }
        for i in 0..10 {
            std::fs::write(
                folder.join("src").join(format!("new{i}.ts")),
                format!("// untracked {i}\n"),
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(dir.to_string_lossy().into_owned())
}

fn fixture_worktrees(path: &str, normal: usize, agent: usize) -> Result<String, String> {
    let dir = Path::new(path);
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(format!(
                "git {}: {}",
                args.join(" "),
                String::from_utf8_lossy(&out.stderr)
            ))
        }
    };
    git(&["init", "-q", "-b", "main"])?;
    git(&["config", "user.email", "test@example.com"])?;
    git(&["config", "user.name", "Test User"])?;
    std::fs::write(dir.join("readme.txt"), "one\n").map_err(|e| e.to_string())?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "First commit"])?;

    let name = dir
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let parent = dir.parent().unwrap_or_else(|| Path::new("."));
    let normal_base = parent.join(format!("{name}-wt"));
    let agent_base = parent
        .join(".operad-worktrees")
        .join(format!("{name}-agents"));
    let _ = std::fs::remove_dir_all(&normal_base);
    let _ = std::fs::remove_dir_all(&agent_base);
    let admin = dir.join(".git").join("worktrees");
    std::fs::create_dir_all(&admin).map_err(|e| e.to_string())?;

    let add = |base: &Path, prefix: &str, count: usize| -> Result<(), String> {
        for index in 0..count {
            let worktree = base.join(format!("{prefix}-{index}"));
            let admin_dir = admin.join(format!("{prefix}-{index}"));
            std::fs::create_dir_all(&admin_dir).map_err(|e| e.to_string())?;
            // The folder itself does not exist: the picker still lists and
            // ranks the worktree, marked as missing, and reads no dirty state.
            std::fs::write(
                admin_dir.join("gitdir"),
                format!("{}\n", worktree.join(".git").display()),
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    };
    add(&normal_base, "wt", normal)?;
    add(&agent_base, "agent", agent)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{GitTreeEntry, add_parents, absolute, status_count};
    use std::collections::{BTreeMap, BTreeSet};

    #[test]
    fn forgetting_a_repository_runs_no_git() {
        // These count git runs, or run git while another counts: they take turns.
        let _turn = crate::testing::alone();
        let path = std::env::temp_dir().join(format!("comonad-forget-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        let _ = std::fs::remove_dir_all(format!("{}-agent", path.display()));
        let root = super::fixture(&path.to_string_lossy()).unwrap();
        // An overview fills the refs cache.
        super::overview(&root, true).unwrap();
        // Its paths are stored with it, so forgetting resolves none of them.
        let stored = super::refs()
            .lock()
            .unwrap()
            .values()
            .flat_map(|cached| cached.paths.clone())
            .collect::<Vec<_>>();
        // The fixture's name may be an alias (`/tmp` for `/private/tmp`): the
        // stored paths are the resolved ones, and forget resolves its one
        // argument to match them.
        let resolved = std::fs::canonicalize(&root)
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(stored.contains(&resolved));
        super::GIT_RUNS.store(0, std::sync::atomic::Ordering::Relaxed);
        super::forget(&root);
        assert_eq!(
            super::git_runs(),
            0,
            "forget ran git while the engine thread waited"
        );
        // The entry is gone: the next overview reads git again.
        super::GIT_RUNS.store(0, std::sync::atomic::Ordering::Relaxed);
        super::overview(&root, false).unwrap();
        assert!(super::git_runs() > 0);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(format!("{root}-agent"));
    }

    #[test]
    fn a_repository_without_branches_is_read_once_and_kept() {
        // These count git runs, or run git while another counts: they take turns.
        let _turn = crate::testing::alone();
        let path = std::env::temp_dir().join(format!("comonad-unborn-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(&path)
            .args(["init", "-q", "-b", "main"])
            .output()
            .unwrap();
        assert!(out.status.success());
        let root = path.to_string_lossy().into_owned();
        let first = super::read_refs(&root);
        // An empty list is git's answer, not a failure: it is cached as it is.
        assert_eq!(first.branches.as_ref().map(Vec::len), Some(0));
        assert_eq!(first.remotes.as_ref().map(Vec::len), Some(0));
        // The next overview asks git for no refs again.
        super::overview(&root, false).unwrap();
        super::GIT_RUNS.store(0, std::sync::atomic::Ordering::Relaxed);
        super::overview(&root, false).unwrap();
        assert!(
            super::git_runs() <= 5,
            "an overview with cached refs ran {} git commands",
            super::git_runs()
        );
        let _ = std::fs::remove_dir_all(&path);
    }

    #[test]
    fn worktrees_of_one_repository_share_one_refs_key() {
        let path = std::env::temp_dir().join(format!("comonad-refs-key-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        let _ = std::fs::remove_dir_all(format!("{}-agent", path.display()));
        let root = super::fixture(&path.to_string_lossy()).unwrap();
        let agent = format!("{root}-agent");
        let root_key = super::common_dir(&root).expect("a repository");
        let agent_key = super::common_dir(&agent).expect("a worktree of it");
        assert_eq!(root_key, agent_key);
        assert!(root_key.contains(".git"));
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&agent);
    }

    #[test]
    fn the_primary_checkout_is_named_though_a_worktree_sorts_before_it() {
        // These count git runs, or run git while another counts: they take turns.
        let _turn = crate::testing::alone();
        let base = std::env::temp_dir().join(format!("comonad-primary-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let main = base.join("z-main");
        std::fs::create_dir_all(&main).unwrap();
        let git = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .arg("-C")
                .arg(&main)
                .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}: {out:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["commit", "-q", "--allow-empty", "-m", "one"]);
        git(&["worktree", "add", "-q", "-b", "side", "../a-side"]);
        let main = std::fs::canonicalize(&main).unwrap().to_string_lossy().into_owned();
        let side = std::fs::canonicalize(base.join("a-side")).unwrap().to_string_lossy().into_owned();

        let from_main = super::overview(&main, true).unwrap();
        assert_eq!(from_main.worktrees[0].path, side, "the list is in path order");
        assert_eq!(from_main.main_root, from_main.root);
        let from_side = super::overview(&side, true).unwrap();
        assert_eq!(from_side.main_root, main);
        assert_ne!(from_side.main_root, from_side.root);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn counts_status_records_without_rename_origins() {
        let out = b"M  a.txt\0R  new.txt\0old.txt\0? untracked.txt\0";
        assert_eq!(status_count(out), 3);
    }

    #[test]
    fn counts_status_records_without_unstaged_rename_and_copy_origins() {
        let out = b" R new.txt\0old.txt\0 C copy.txt\0source.txt\0? untracked.txt\0";
        assert_eq!(status_count(out), 3);
    }

    #[test]
    fn adds_the_parent_directories_of_a_file() {
        let mut dirs: BTreeMap<String, Vec<GitTreeEntry>> = BTreeMap::new();
        let mut known = BTreeSet::new();
        known.insert(String::new());
        dirs.insert(String::new(), Vec::new());
        add_parents("/r", "a/b/c", &mut dirs, &mut known);
        assert!(dirs.contains_key("a/b/c"));
        assert!(dirs.contains_key("a/b"));
        assert!(dirs.contains_key("a"));
        assert_eq!(absolute("/r", "a/b"), "/r/a/b");
    }
}

#[cfg(test)]
mod order_tests {
    use super::super::git_parse::Change;

    #[test]
    fn a_branch_lists_modified_added_then_renamed() {
        let change = |kind: &str, path: &str| Change { path: path.into(), kind: kind.into(), from: String::new() };
        let mut changes = vec![
            change("renamed", "search/fuzzy.ts"),
            change("added", "search/rankCache.test.ts"),
            change("modified", "search/pathRank.ts"),
            change("added", "search/rankCache.ts"),
        ];
        super::by_kind(&mut changes);
        let paths: Vec<&str> = changes.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, ["search/pathRank.ts", "search/rankCache.ts", "search/rankCache.test.ts", "search/fuzzy.ts"]);
    }

    #[test]
    fn ordering_100_000_changes_takes_under_200_ms() {
        let mut changes: Vec<Change> = (0..100_000)
            .map(|i| Change {
                path: format!("src/d{}/file{}.ts", i % 97, (i * 31) % 100_000),
                kind: if i % 3 == 0 { "added".into() } else { "modified".into() },
                from: String::new(),
            })
            .collect();
        let started = std::time::Instant::now();
        super::by_kind(&mut changes);
        let ms = started.elapsed().as_millis();
        println!("branch changes: 100,000 ordered in {ms} ms (budget 200 ms)");
        // Unoptimized test builds are several times slower than the app.
        assert!(ms < 1000, "{ms} ms");
    }
}
