//! The file tree's directory listings, and the disk-sync poll behind them.
//! A large folder is read and sorted here, off the engine thread; while the
//! tree is idle the watcher returns only what changed, so TSX does almost no
//! work each time it looks at the disk.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

use nsh_core::prelude::*;

/// One entry of a directory.
#[derive(Clone, Debug, PartialEq, Eq, JsObject)]
pub struct TreeEntry {
    /// Its absolute path.
    pub path: String,
    /// Its name.
    pub name: String,
    /// It is a directory (a symlink to one too).
    pub is_directory: bool,
}

/// A directory's entries, in the tree's order, and whether the list is cut.
#[derive(Clone, Debug, JsObject)]
pub struct Listing {
    pub entries: Vec<TreeEntry>,
    pub truncated: bool,
}

/// A directory whose listing the watcher looked at again.
#[derive(Clone, Debug, JsObject)]
pub struct DirUpdate {
    pub dir: String,
    /// Its entries, when it changed; empty otherwise.
    pub entries: Vec<TreeEntry>,
    pub truncated: bool,
    /// The directory is gone.
    pub missing: bool,
    /// Why it could not be read, when it is still there.
    pub error: String,
    /// Its listing is in `entries` (not merely unchanged).
    pub changed: bool,
}

/// What one poll of the tree found changed.
#[derive(Clone, Debug, JsObject)]
pub struct TreeRefresh {
    pub listings: Vec<DirUpdate>,
    /// The files changed in the last `recent_ms`.
    pub recent: Vec<String>,
    /// `recent` differs from the previous poll's.
    pub recent_changed: bool,
}

/// The tree's directory listings.
#[module]
pub struct Tree;

#[module]
impl Tree {
    /// Lists `dir` in the tree's order: folders first, then files, each by
    /// name ignoring case; `.git` is left out. At most `limit` entries.
    pub fn list(dir: String, limit: u32) -> Later<Listing> {
        Later::new(async move {
            blocking(move || read_listing(Path::new(&dir), limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Looks at `dirs` under session `id` again: only listings that changed
    /// since the previous poll are returned, unless this is the first poll for
    /// a directory. Files changed in the last `recent_ms` are returned when
    /// that set changes.
    pub fn refresh(
        id: String,
        dirs: Vec<String>,
        limit: u32,
        now_ms: f64,
        recent_ms: f64,
        recent_limit: u32,
    ) -> Later<TreeRefresh> {
        Later::new(async move {
            blocking(move || {
                refresh(
                    &id,
                    &dirs,
                    limit as usize,
                    now_ms,
                    recent_ms,
                    recent_limit as usize,
                )
            })
            .await
            .map_err(|e| e.to_string())
        })
    }

    /// Forgets a watcher and its listings. Takes only the map, never waits for
    /// a poll running on a blocking thread: forgetting a tree must never hold
    /// the UI thread.
    pub fn finish(id: String) {
        watchers()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
    }
}

#[derive(Clone)]
struct CachedListing {
    entries: Vec<TreeEntry>,
    truncated: bool,
    mtime: Option<SystemTime>,
}

#[derive(Default)]
struct WatchState {
    listings: HashMap<String, CachedListing>,
    recent: HashSet<String>,
    recent_initialized: bool,
}

/// Each watcher's state is behind a lock of its own, so a poll on a blocking
/// thread never blocks another session's, nor `finish`, which only takes a
/// watcher out of this map.
fn watchers() -> &'static Mutex<HashMap<String, Arc<Mutex<WatchState>>>> {
    static WATCHERS: OnceLock<Mutex<HashMap<String, Arc<Mutex<WatchState>>>>> = OnceLock::new();
    WATCHERS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn is_git(name: &str) -> bool {
    // `.git`, and a vault's own `.obsidian`: neither is the reader's.
    name == ".git" || name == ".obsidian"
}

fn read_listing(dir: &Path, limit: usize) -> Result<Listing, String> {
    let mut raw: Vec<(String, String, bool)> = Vec::new();
    let entries = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_git(&name) {
            continue;
        }
        let is_directory = entry.file_type().map(|t| t.is_dir()).unwrap_or(false)
            || (entry.file_type().map(|t| t.is_symlink()).unwrap_or(false)
                && std::fs::metadata(entry.path()).is_ok_and(|m| m.is_dir()));
        let lower = name.to_lowercase();
        raw.push((name, lower, is_directory));
    }
    raw.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.1.cmp(&b.1)).then_with(|| a.0.cmp(&b.0)));
    let truncated = raw.len() > limit;
    raw.truncate(limit);
    let entries = raw
        .into_iter()
        .map(|(name, _, is_directory)| TreeEntry {
            path: dir.join(&name).to_string_lossy().into_owned(),
            name,
            is_directory,
        })
        .collect();
    Ok(Listing { entries, truncated })
}

fn refresh(
    id: &str,
    dirs: &[String],
    limit: usize,
    now_ms: f64,
    recent_ms: f64,
    recent_limit: usize,
) -> TreeRefresh {
    let watcher = {
        let mut all = watchers().lock().unwrap_or_else(|e| e.into_inner());
        Arc::clone(all.entry(id.to_owned()).or_default())
    };
    // Locked for this poll alone: another session's poll, starting a session,
    // and forgetting one do not wait for the disk reads below.
    let mut state = watcher.lock().unwrap_or_else(|e| e.into_inner());
    let mut updates = Vec::new();

    for dir in dirs {
        let path = PathBuf::from(dir);
        let meta = std::fs::metadata(&path);
        let Ok(meta) = meta else {
            if state.listings.remove(dir).is_some() {
                updates.push(DirUpdate {
                    dir: dir.clone(),
                    entries: Vec::new(),
                    truncated: false,
                    missing: true,
                    error: String::new(),
                    changed: false,
                });
            }
            continue;
        };
        if !meta.is_dir() {
            if state.listings.remove(dir).is_some() {
                updates.push(DirUpdate {
                    dir: dir.clone(),
                    entries: Vec::new(),
                    truncated: false,
                    missing: true,
                    error: String::new(),
                    changed: false,
                });
            }
            continue;
        }
        let mtime = meta.modified().ok();
        let cached = state.listings.get(dir);
        if cached.is_some_and(|c| c.mtime.is_some() && c.mtime == mtime) {
            continue;
        }
        match read_listing(&path, limit) {
            Ok(listing) => {
                let changed = cached.is_none_or(|c| {
                    c.entries != listing.entries || c.truncated != listing.truncated
                });
                state.listings.insert(
                    dir.clone(),
                    CachedListing {
                        entries: listing.entries.clone(),
                        truncated: listing.truncated,
                        mtime,
                    },
                );
                if changed {
                    updates.push(DirUpdate {
                        dir: dir.clone(),
                        entries: listing.entries,
                        truncated: listing.truncated,
                        missing: false,
                        error: String::new(),
                        changed: true,
                    });
                }
            }
            Err(error) => {
                state.listings.remove(dir);
                updates.push(DirUpdate {
                    dir: dir.clone(),
                    entries: Vec::new(),
                    truncated: false,
                    missing: false,
                    error,
                    changed: false,
                });
            }
        }
    }

    let mut files = Vec::new();
    for dir in dirs {
        if let Some(listing) = state.listings.get(dir) {
            for entry in &listing.entries {
                if !entry.is_directory {
                    files.push(entry.path.clone());
                    if files.len() >= recent_limit {
                        break;
                    }
                }
            }
        }
        if files.len() >= recent_limit {
            break;
        }
    }
    let mut recent_set = HashSet::new();
    for file in files {
        let Ok(meta) = std::fs::metadata(&file) else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let Ok(since) = modified.duration_since(SystemTime::UNIX_EPOCH) else {
            continue;
        };
        if now_ms - since.as_secs_f64() * 1000.0 < recent_ms {
            recent_set.insert(file);
        }
    }
    let recent_changed = !state.recent_initialized || recent_set != state.recent;
    if recent_changed {
        state.recent = recent_set;
        state.recent_initialized = true;
    }
    TreeRefresh {
        listings: updates,
        recent: state.recent.iter().cloned().collect(),
        recent_changed,
    }
}

#[cfg(test)]
mod tests {
    use super::read_listing;

    /// A poll holds its watcher's own lock while it reads the disk. Forgetting
    /// the watcher — which the app does when a folder goes — must not wait for
    /// that poll: the window would freeze behind it.
    #[test]
    fn forgetting_a_watcher_never_waits_for_its_poll() {
        let _alone = crate::testing::alone();
        use super::{watchers, Tree};
        use std::sync::Arc;
        use std::time::Duration;

        let id = format!("forget-{}", std::process::id());
        let watcher = {
            let mut all = watchers().lock().unwrap_or_else(|e| e.into_inner());
            Arc::clone(all.entry(id.clone()).or_default())
        };
        let poll = watcher.lock().unwrap_or_else(|e| e.into_inner());
        let (waited, ()) = crate::testing::timed(|| Tree::finish(id.clone()));
        drop(poll);
        crate::testing::expect_within_budget("finish while a poll holds the watcher", waited, Duration::from_millis(50));
        assert!(watchers()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&id)
            .is_none());
    }

    #[test]
    fn lists_folders_first_and_leaves_git_out() {
        let dir = std::env::temp_dir().join(format!("comonad-tree-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join("a.txt"), "").unwrap();
        let listing = read_listing(&dir, 10).unwrap();
        assert_eq!(
            listing
                .entries
                .iter()
                .map(|e| e.name.as_str())
                .collect::<Vec<_>>(),
            vec!["src", "a.txt"]
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
