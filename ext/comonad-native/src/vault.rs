//! A folder read as an Obsidian vault: its notes' names and aliases, the files
//! an embed can show, and the links between notes. A vault is a folder with
//! `.obsidian/` in it or in an ancestor; outside one, the folder itself is
//! indexed, so Obsidian syntax still resolves names there.
//!
//! The index is built here, off the engine thread: a vault of 20,000 notes and
//! 200,000 links reads, names and links in under two seconds, a link resolves
//! from it in microseconds, and a note's backlinks are found under 50 ms.
//! `refresh` looks again and hands back only what changed, updating the link
//! index file by file, so the app can keep it current without walking the
//! vault in TSX. Unlinked mentions scan note texts here too, off the engine
//! thread.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use nsh_core::prelude::*;
use crate::quick_open::rank_texts;
use regex::{Regex, RegexBuilder};

/// A note's name resolved in the vault, with its headings and blocks: the source of a `[[Note#` or `[[Note^` completion.
#[derive(Clone, Debug, JsObject)]
pub struct VaultAnchor {
    /// The heading's text, or a block's id.
    pub label: String,
    /// A block id (`^id`), not a heading.
    pub block: bool,
}

/// A completion the vault offers: a note, an attachment, a tag, a heading, a
/// block or a path, with what accepting it inserts.
#[derive(Clone, Debug, JsObject)]
pub struct VaultSuggestion {
    /// What the list shows.
    pub label: String,
    /// What accepting it inserts.
    pub insert_text: String,
    /// What the query is matched against (its name, aliases and path).
    pub filter_text: String,
    /// More about it (its path, an alias, how many notes have a tag).
    pub detail: Option<String>,
    /// `note`, `attachment`, `tag`, `heading`, `block` or `path`.
    pub kind: String,
    /// Higher is better.
    pub score: f64,
}

/// What renaming a note's links did.
#[derive(Clone, Debug, JsObject)]
pub struct VaultLinkUpdate {
    /// The notes whose links were rewritten.
    pub files: u32,
    /// The links rewritten.
    pub links: u32,
}

/// A prepared link update: the rewritten notes are kept in the module until
/// the rename succeeds, so a failed rename leaves every link as it was.
#[derive(Clone, Debug, JsObject)]
pub struct VaultLinkPlan {
    /// Names the plan for `apply_rename_links` and `discard_rename_links`.
    pub id: String,
    pub files: u32,
    pub links: u32,
}

/// A file a link can name: a note (`.md`, with its aliases) or an attachment.
#[derive(Clone, Debug, JsObject)]
pub struct VaultEntry {
    /// Its absolute path.
    pub path: String,
    /// Its path from the vault root, with `/` separators.
    pub rel: String,
    /// Its file name (`Note.md`, `image.png`).
    pub name: String,
    /// Its name without `.md`, for a note.
    pub base: String,
    /// It is a note.
    pub note: bool,
    /// The aliases its front matter gives it.
    pub aliases: Vec<String>,
}

/// The index of a folder or vault.
#[derive(Clone, Debug, JsObject)]
pub struct VaultIndex {
    /// The session its refreshes name.
    pub id: String,
    /// The folder the index starts from, as the caller gave it.
    pub start: String,
    /// The vault root: the folder with `.obsidian/`, or `start` outside a vault.
    pub root: String,
    /// A vault was found.
    pub vault: bool,
    /// The attachment folder `.obsidian/app.json` names, from the root; empty when none.
    pub attachment_folder: String,
    pub entries: Vec<VaultEntry>,
}

/// What a refresh found: the files added or changed, and the files gone.
#[derive(Clone, Debug, JsObject)]
pub struct VaultRefresh {
    pub entries: Vec<VaultEntry>,
    pub removed: Vec<String>,
    /// The root is gone.
    pub missing: bool,
}

/// The folder a note's vault is rooted at, found before its index is read.
#[derive(Clone, Debug, JsObject)]
pub struct VaultLocation {
    /// The vault root: the nearest folder with `.obsidian/`, else `fallback`.
    pub root: String,
    /// A vault was found.
    pub vault: bool,
}

/// A name resolved in the vault: where it leads, and whether it is a note.
#[derive(Clone, Debug, JsObject)]
pub struct VaultTarget {
    /// The absolute path, or `None` when nothing has that name.
    pub path: Option<String>,
    /// It is a note (Markdown).
    pub note: bool,
}

/// One note's link to the open note, for the Backlinks panel.
#[derive(Clone, Debug, JsObject)]
pub struct VaultBacklink {
    /// The linking note's absolute path.
    pub path: String,
    /// Its path from the vault root.
    pub rel: String,
    /// Its file name.
    pub name: String,
    /// The link's line, from 0.
    pub line: u32,
    /// The line around the link, trimmed to one line.
    pub excerpt: String,
    /// Where the link starts in `excerpt`, in UTF-16 units.
    pub match_start: u32,
    /// Where the link ends in `excerpt`, not included, in UTF-16 units.
    pub match_end: u32,
    /// `wikilink`, `embed` or `markdown`.
    pub kind: String,
    /// The heading or block the link names, if any.
    pub anchor: Option<String>,
}

/// A note that a link of a text names.
#[derive(Clone, Debug, PartialEq, JsObject)]
pub struct VaultWritten {
    /// A wikilink's or embed's name, or a Markdown link's path from the root.
    pub name: String,
    /// The link is a standard Markdown one, so `name` is that very file.
    pub markdown: bool,
}

/// A plain-text occurrence of the open note's name or alias.
#[derive(Clone, Debug, JsObject)]
pub struct VaultMention {
    /// The note that mentions it.
    pub path: String,
    /// Its path from the vault root.
    pub rel: String,
    /// Its file name.
    pub name: String,
    /// The mention's line, from 0.
    pub line: u32,
    /// The line around the mention, trimmed to one line.
    pub excerpt: String,
    /// Where the name starts in `excerpt`, in UTF-16 units.
    pub match_start: u32,
    /// Where the name ends in `excerpt`, not included, in UTF-16 units.
    pub match_end: u32,
}

/// A test hook for the reverse index: its refs, the live links, and refs
/// whose entry or link is gone.
#[derive(Clone, Debug, JsObject)]
pub struct VaultCandidateCheck {
    pub candidates: u64,
    pub links: u64,
    pub stale: u64,
}

#[derive(Clone)]
struct StoredEntry {
    entry: VaultEntry,
    mtime_ms: f64,
    size: f64,
    links: Vec<RawLink>,
    /// Byte ranges of links (and their destinations), blanked when mentions are searched.
    link_spans: Vec<(u32, u32)>,
    /// The note's headings, in order.
    headings: Vec<String>,
    /// The note's block ids (the `^id` of a block).
    blocks: Vec<String>,
    /// The tags it writes (`#tag`), without the `#`.
    tags: Vec<String>,
}

#[derive(Clone, Debug)]
enum RawTarget {
    /// A wikilink's name; empty for a link to a heading of the same note.
    Wiki(String),
    /// An embed's name or attachment.
    Embed(String),
    /// A standard Markdown link's absolute path.
    Markdown(String),
}

#[derive(Clone, Debug)]
struct RawLink {
    /// Where the link starts in its note, in bytes.
    at: usize,
    line: u32,
    start: u32,
    end: u32,
    /// The reverse-index key: a name, `self:<rel>`, or `md:<path>`.
    key: String,
    target: RawTarget,
    anchor: Option<String>,
    excerpt: String,
}

/// A link in the reverse index: an index into its source note's links.
#[derive(Clone)]
struct CandidateRef {
    rel: String,
    index: usize,
    line: u32,
    start: u32,
}

/// One directory as the index last saw it: its mtime, and its immediate files
/// and folders. A refresh looks again only at the folders whose mtime moved,
/// so a content change in one note does not walk the vault.
#[derive(Clone, Default)]
struct DirCache {
    files: Vec<String>,
    dirs: Vec<String>,
}

/// The name maps one index snapshot resolves names from.
#[derive(Default)]
struct Lookup {
    notes_by_stem: HashMap<String, Vec<VaultEntry>>,
    notes_by_alias: HashMap<String, Vec<VaultEntry>>,
    notes_by_rel: HashMap<String, VaultEntry>,
    files_by_name: HashMap<String, Vec<VaultEntry>>,
    files_by_rel: HashMap<String, VaultEntry>,
}

/// The paths changed since the last refresh, and whether the watcher lost events
/// and a full rescan is needed.
#[derive(Default)]
struct WatchDirty {
    paths: HashSet<PathBuf>,
    rescan: bool,
}

struct Index {
    root: String,
    attachment: String,
    entries: HashMap<String, StoredEntry>,
    lookup: Lookup,
    /// The links by the name or path they ask for: the Backlinks panel's index.
    candidates: HashMap<String, Vec<CandidateRef>>,
    /// The folders walked so far, by their path from the root (the root is "").
    dirs: HashMap<String, DirCache>,
    /// The filesystem watcher for this vault, and the paths it has reported.
    watcher: Option<RecommendedWatcher>,
    dirty: Arc<Mutex<WatchDirty>>,
    /// How many file metadata calls a refresh made; a test hook for idle refreshes.
    metadata_calls: Arc<AtomicU64>,
    /// Wait for the watcher after the index is built, and after each change.
    wait_for_events: bool,
}

/// The vault index.
#[module]
pub struct Vault;

#[module]
impl Vault {
    /// Finds the vault that `start` (the open note, or a folder) is in: the
    /// nearest folder at or above its own with `.obsidian/`, else `fallback`
    /// (the open folder, or empty). A few directory lookups, so the app can
    /// key its session by the root before the index is built.
    pub fn locate(start: String, fallback: String) -> VaultLocation {
        locate(&start, &fallback)
    }

    /// Finds the vault that `start` (the open note, or a folder) is in,
    /// climbing from its folder, and indexes it. Outside a vault, `fallback`
    /// (the open folder, or empty) is indexed instead, so names still resolve
    /// within the folder the window shows.
    ///
    /// Remembers the index under an id for `refresh`, `resolve`, `backlinks`,
    /// `unlinked` and `close`.
    pub fn index(start: String, fallback: String) -> Later<VaultIndex> {
        Later::new(async move {
            blocking(move || index(&start, &fallback))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Looks at the indexed folder again: the notes added or changed, the
    /// files removed. The index and its links stay current for later calls.
    pub fn refresh(id: String) -> Later<VaultRefresh> {
        Later::new(async move {
            blocking(move || refresh(&id))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Resolves a note link (`notes_only`) or any file by its name or path
    /// from `from`, the note that links: an explicit vault path first, else by
    /// name anywhere (the same folder and the shortest path first), by alias
    /// for a note. The vault's one resolver: the Markdown view and the
    /// Backlinks panel both use it.
    pub fn resolve(id: String, name: String, from: String, notes_only: bool) -> VaultTarget {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(&id) else {
            return VaultTarget {
                path: None,
                note: false,
            };
        };
        let from_rel = rel_from_root(&index.root, &from);
        let found = resolve_entry(&index.lookup, &name, &from_rel, notes_only);
        VaultTarget {
            path: found.as_ref().map(|entry| entry.path.clone()),
            note: found.map(|entry| entry.note).unwrap_or(false),
        }
    }

    /// Resolves an embed's file by name, preferring the vault's attachment
    /// folder, then the same folder and the shortest path.
    pub fn resolve_attachment(id: String, name: String, from: String) -> VaultTarget {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(&id) else {
            return VaultTarget {
                path: None,
                note: false,
            };
        };
        let from_rel = rel_from_root(&index.root, &from);
        let found = resolve_attachment(&index.lookup, &index.attachment, &name, &from_rel);
        VaultTarget {
            path: found.as_ref().map(|entry| entry.path.clone()),
            note: found.map(|entry| entry.note).unwrap_or(false),
        }
    }

    /// The notes that `text`, the note at `from`, links to, by wikilink, embed
    /// or Markdown link: each once, in the order the text names them, itself
    /// left out. The text is the one shown, which need not be the disk's.
    pub fn outgoing(id: String, from: String, text: String) -> Later<Vec<String>> {
        Later::new(async move {
            blocking(move || outgoing(&id, &from, &text))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The same links as they are written, unresolved, for a branch browsed
    /// from git objects, whose files the index does not have. `root` and `from`
    /// are the branch view's.
    pub fn written_links(root: String, from: String, text: String) -> Later<Vec<VaultWritten>> {
        Later::new(async move {
            let written = blocking(move || {
                let rel = rel_from_root(&root, &from);
                written_links(&text, Path::new(&root), &rel)
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok::<_, String>(written)
        })
    }

    /// The notes that link to the note at `path`: wikilinks, embeds and
    /// standard Markdown links, grouped here by note and in line order. The
    /// open note itself is not one of them.
    pub fn backlinks(id: String, path: String) -> Later<Vec<VaultBacklink>> {
        Later::new(async move {
            blocking(move || backlinks(&id, &path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The notes that contain the note at `path`'s name or one of its aliases
    /// as plain text (whole words, case-insensitive, outside code and links).
    pub fn unlinked(id: String, path: String) -> Later<Vec<VaultMention>> {
        Later::new(async move {
            blocking(move || unlinked(&id, &path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// How many file metadata calls refreshes made since the last reset, for
    /// the idle-refresh test hook.
    pub fn metadata_calls(id: String) -> u64 {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        state
            .get(&id)
            .map(|index| index.metadata_calls.load(Ordering::Relaxed))
            .unwrap_or(0)
    }

    /// Resets the metadata-call count, for the idle-refresh test hook.
    pub fn reset_metadata_calls(id: String) {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = state.get(&id) {
            index.metadata_calls.store(0, Ordering::Relaxed);
        }
    }

    /// Checks that every reverse-index candidate points at a live entry and
    /// link, for tests.
    pub fn candidate_check(id: String) -> VaultCandidateCheck {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(&id) else {
            return VaultCandidateCheck {
                candidates: 0,
                links: 0,
                stale: 0,
            };
        };
        let mut candidates = 0;
        let mut stale = 0;
        for list in index.candidates.values() {
            candidates += list.len() as u64;
            for candidate in list {
                if index
                    .entries
                    .get(&candidate.rel)
                    .is_none_or(|entry| candidate.index >= entry.links.len())
                {
                    stale += 1;
                }
            }
        }
        VaultCandidateCheck {
            candidates,
            links: index
                .entries
                .values()
                .map(|entry| entry.links.len() as u64)
                .sum(),
            stale,
        }
    }

    /// The headings and block ids of the note at `path`: what `[[Note#` and
    /// `[[Note^` complete.
    pub fn anchors(id: String, path: String) -> Later<Vec<VaultAnchor>> {
        Later::new(async move {
            blocking(move || anchors(&id, &path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// What `kind` of names complete for `query`: notes (by name, alias or
    /// path), attachments, paths or tags. `recent` (paths from the vault root,
    /// most recent first) come first.
    pub fn suggest(
        id: String,
        kind: String,
        query: String,
        limit: u32,
        recent: Vec<String>,
    ) -> Later<Vec<VaultSuggestion>> {
        Later::new(async move {
            blocking(move || suggest(&id, &kind, &query, limit as usize, &recent))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// How many links across the vault point at the note at `rel`.
    pub fn link_count(id: String, rel: String) -> u32 {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(&id) else {
            return 0;
        };
        let old_rel = rel_from_root(&index.root, &rel);
        link_count_in(index, &old_rel)
    }

    /// Rewrites every link that points at the note at `from_rel` so it points
    /// at `to_rel`, after the file was renamed: wikilinks, embeds and standard
    /// Markdown links and definitions. Returns how many notes and links changed.
    pub fn rename_links(id: String, from_rel: String, to_rel: String) -> Later<VaultLinkUpdate> {
        Later::new(async move {
            blocking(move || rename_links(&id, &from_rel, &to_rel))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Prepares the link updates a rename needs, without writing anything:
    /// `apply_rename_links` writes them once the file has moved, and
    /// `discard_rename_links` drops them when it did not.
    pub fn prepare_rename_links(id: String, from_rel: String, to_rel: String) -> Later<VaultLinkPlan> {
        Later::new(async move {
            blocking(move || prepare_rename_links(&id, &from_rel, &to_rel))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Writes a prepared link update, and forgets it.
    pub fn apply_rename_links(plan: String) -> Later<VaultLinkUpdate> {
        Later::new(async move {
            blocking(move || apply_rename_links(&plan))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Forgets a prepared link update without writing it.
    pub fn discard_rename_links(plan: String) {
        link_plans()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&plan);
    }

    /// Forgets an index. Runs off the engine thread: a rescan holds the
    /// indexes while it walks the vault, and closing one must never hold the
    /// UI thread behind it.
    pub fn close(id: String) -> Later<()> {
        Later::new(async move {
            blocking(move || {
                indexes()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id)
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok::<(), String>(())
        })
    }
}

fn indexes() -> &'static Mutex<HashMap<String, Index>> {
    static INDEXES: OnceLock<Mutex<HashMap<String, Index>>> = OnceLock::new();
    INDEXES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("vault-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn start_watcher(
    root: &Path,
    dirty: &Arc<Mutex<WatchDirty>>,
) -> notify::Result<RecommendedWatcher> {
    let sink = Arc::clone(dirty);
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let mut state = sink.lock().unwrap_or_else(|e| e.into_inner());
        match result {
            Ok(event) if event.need_rescan() => {
                state.rescan = true;
                state.paths.clear();
            }
            Ok(event)
                if event.kind.is_access()
                    || matches!(event.kind, EventKind::Modify(ModifyKind::Metadata(_))) => {}
            Ok(event) => {
                state.paths.extend(event.paths);
            }
            Err(_) => {
                state.rescan = true;
                state.paths.clear();
            }
        }
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    Ok(watcher)
}

/// The folder a starting path names: the path itself when it is a folder, else
/// its parent.
fn folder_of(start: &Path) -> PathBuf {
    if start.is_dir() {
        return start.to_path_buf();
    }
    start
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| start.to_path_buf())
}

/// The vault root for `start`: the nearest folder with `.obsidian/`, or `start`'s
/// folder outside a vault.
fn find_root(start: &Path) -> (PathBuf, bool) {
    let folder = folder_of(start);
    let mut at: Option<&Path> = Some(&folder);
    while let Some(dir) = at {
        if dir.join(".obsidian").is_dir() {
            return (dir.to_path_buf(), true);
        }
        at = dir.parent();
    }
    (folder, false)
}

fn is_skipped(name: &str) -> bool {
    name == ".git" || name == ".obsidian" || name == ".trash" || name == "node_modules"
}

fn relative_dir(root: &Path, dir: &Path) -> String {
    dir.strip_prefix(root)
        .unwrap_or(dir)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Walks `dir` under `root`, collecting its files and recording every folder's
/// immediate children and mtime for the next refresh.
fn walk(root: &Path, dir: &Path, files: &mut Vec<PathBuf>, dirs: &mut HashMap<String, DirCache>) {
    let rel = relative_dir(root, dir);
    let mut cache = DirCache::default();
    let Ok(read) = std::fs::read_dir(dir) else {
        dirs.insert(rel, cache);
        return;
    };
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if is_skipped(&name) {
            continue;
        }
        let path = item.path();
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        let child = if rel.is_empty() {
            name
        } else {
            format!("{rel}/{name}")
        };
        if meta.is_dir() {
            cache.dirs.push(child);
            walk(root, &path, files, dirs);
        } else if meta.is_file() {
            cache.files.push(child);
            files.push(path);
        }
    }
    dirs.insert(rel, cache);
}

/// The attachment folder `app.json` names, relative to the root.
fn attachment_folder(root: &Path) -> String {
    let path = root.join(".obsidian").join("app.json");
    let Ok(text) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
        return String::new();
    };
    json.get("attachmentFolderPath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim_matches('/')
        .to_owned()
}

/// The aliases a note's front matter gives: `aliases:` or `alias:`, inline
/// (`[a, b]`, `a, b`) or as a list of `- a` lines. `+++` front matter is read
/// the same way, for the names it may hold.
pub(crate) fn parse_aliases(text: &str) -> Vec<String> {
    let mut lines = text.lines();
    let Some(open) = lines.next() else {
        return Vec::new();
    };
    let open = open.trim_end();
    if open != "---" && open != "+++" {
        return Vec::new();
    }
    let close = open;
    let mut out = Vec::new();
    while let Some(line) = lines.next() {
        let trimmed = line.trim_end();
        if trimmed == close || (close == "---" && trimmed == "...") {
            break;
        }
        let body = line.trim_start();
        if body.starts_with('#') || body.is_empty() {
            continue;
        }
        let Some((key, rest)) = body.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if key != "aliases" && key != "alias" {
            continue;
        }
        let rest = rest.trim();
        if rest.is_empty() {
            // A block list on the lines below.
            for item in lines.by_ref() {
                let item = item.trim();
                if let Some(value) = item.strip_prefix("- ") {
                    push_alias(&mut out, value);
                } else if item.is_empty() {
                    continue;
                } else {
                    break;
                }
            }
        } else if rest.starts_with('[') {
            let inner = rest.trim_start_matches('[').trim_end_matches(']');
            for value in inner.split(',') {
                push_alias(&mut out, value);
            }
        } else {
            for value in rest.split(',') {
                push_alias(&mut out, value);
            }
        }
    }
    out
}

fn push_alias(out: &mut Vec<String>, value: &str) {
    let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
    if !value.is_empty() {
        out.push(value.to_owned());
    }
}

fn note_name(path: &Path) -> (String, String, bool) {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let lower = name.to_lowercase();
    let note = lower.ends_with(".md") || lower.ends_with(".markdown");
    let base = if note {
        name.rsplit_once('.')
            .map(|(b, _)| b.to_owned())
            .unwrap_or_else(|| name.clone())
    } else {
        String::new()
    };
    (name, base, note)
}

fn read_text(path: &Path) -> String {
    std::fs::read(path)
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

/// The parts of a note the completion reads: its headings, block ids and tags.
#[derive(Default)]
struct NoteMeta {
    headings: Vec<String>,
    blocks: Vec<String>,
    tags: Vec<String>,
}

fn note_meta(text: &str) -> NoteMeta {
    let mut meta = NoteMeta::default();
    let mut fence: Option<(u8, usize)> = None;
    for line in text.lines() {
        if let Some((ch, length)) = fence {
            if closes_fence(line, ch, length) {
                fence = None;
            }
            continue;
        }
        if let Some((ch, length)) = fence_open(line) {
            fence = Some((ch, length));
            continue;
        }
        let trimmed = line.trim_start();
        if trimmed.starts_with('#') {
            let hashes = trimmed.chars().take_while(|c| *c == '#').count();
            let rest = &trimmed[hashes..];
            if hashes <= 6 && rest.chars().next().map_or(false, |c| c == ' ' || c == '\t') {
                let mut heading = rest.trim().trim_end_matches('#').trim().to_owned();
                if !heading.is_empty() {
                    heading = heading.replace("\u{FEFF}", "");
                    meta.headings.push(heading);
                }
            }
        }
        if let Some(id) = block_id_of(line) {
            meta.blocks.push(id);
        }
        for tag in tags_of(line) {
            if !meta.tags.contains(&tag) {
                meta.tags.push(tag);
            }
        }
    }
    for tag in front_matter_tags(text) {
        if !meta.tags.contains(&tag) {
            meta.tags.push(tag);
        }
    }
    meta
}

/// The tags a note's front matter names (`tags: [a, b]`, a `tags:` list, or
/// `tag: a`), without the `#`.
fn front_matter_tags(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return out;
    }
    let mut list = false;
    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            break;
        }
        if list {
            if let Some(item) = trimmed.strip_prefix('-') {
                if let Some(tag) = clean_tag(item) {
                    out.push(tag);
                }
                continue;
            }
            list = false;
        }
        let Some((key, rest)) = trimmed.split_once(':') else {
            continue;
        };
        if key.trim() != "tags" && key.trim() != "tag" {
            continue;
        }
        let rest = rest.trim();
        if rest.starts_with('[') {
            for part in rest.trim_start_matches('[').trim_end_matches(']').split(',') {
                if let Some(tag) = clean_tag(part) {
                    out.push(tag);
                }
            }
        } else if rest.is_empty() {
            list = true;
        } else if let Some(tag) = clean_tag(rest) {
            out.push(tag);
        }
    }
    out
}

fn clean_tag(raw: &str) -> Option<String> {
    let tag = raw.trim().trim_matches(|c| c == '"' || c == '\'').trim_start_matches('#').trim();
    if tag.is_empty() || tag.contains(char::is_whitespace) {
        return None;
    }
    Some(tag.to_owned())
}

/// The `^id` a line ends with, without the caret.
fn block_id_of(line: &str) -> Option<String> {
    let at = line.rfind('^')?;
    let before = line[..at].chars().next_back()?;
    if before != ' ' && before != '\t' {
        return None;
    }
    let id = line[at + 1..].trim();
    if id.is_empty() || id.contains(char::is_whitespace) {
        return None;
    }
    if !id.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    Some(id.to_owned())
}

fn tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?:^|[ \t])#([\p{L}\p{N}_/-]+)").expect("tag regex"))
}

fn tags_of(line: &str) -> Vec<String> {
    tag_re()
        .captures_iter(line)
        .filter_map(|cap| {
            let tag = &cap[1];
            // A number alone is a heading or an issue number, not a tag.
            if tag.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            Some(tag.to_owned())
        })
        .collect()
}

fn entry_of(root: &Path, path: &Path) -> (VaultEntry, f64, f64, Vec<RawLink>, Vec<(u32, u32)>, NoteMeta) {
    let rel = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    let (name, base, note) = note_name(path);
    let meta = std::fs::metadata(path);
    let mtime_ms = meta
        .as_ref()
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    let size = meta.map(|m| m.len() as f64).unwrap_or(0.0);
    let text = if note { read_text(path) } else { String::new() };
    let aliases = if note {
        parse_aliases(&text)
    } else {
        Vec::new()
    };
    let (links, link_spans) = if note {
        parse_links(&text, root, &rel)
    } else {
        (Vec::new(), Vec::new())
    };
    let meta = if note { note_meta(&text) } else { NoteMeta::default() };
    (
        VaultEntry {
            path: path.to_string_lossy().into_owned(),
            rel,
            name,
            base,
            note,
            aliases,
        },
        mtime_ms,
        size,
        links,
        link_spans,
        meta,
    )
}

fn read_entries(root: &Path, files: &[PathBuf]) -> HashMap<String, StoredEntry> {
    // Reading each note's text and links is the cost: split it across threads,
    // so a vault of 20,000 notes and 200,000 links stays under two seconds.
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8);
    let chunk = files.len().div_ceil(threads).max(1);
    let mut out = HashMap::with_capacity(files.len());
    std::thread::scope(|scope| {
        let handles: Vec<_> = files
            .chunks(chunk)
            .map(|part| {
                scope.spawn(move || {
                    part.iter()
                        .map(|path| {
                            let rel = path
                                .strip_prefix(root)
                                .unwrap_or(path)
                                .to_string_lossy()
                                .replace('\\', "/");
                            let (entry, mtime_ms, size, links, link_spans, meta) = entry_of(root, path);
                            (
                                rel,
                                StoredEntry {
                                    entry,
                                    mtime_ms,
                                    size,
                                    links,
                                    link_spans,
                                    headings: meta.headings,
                                    blocks: meta.blocks,
                                    tags: meta.tags,
                                },
                            )
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        for handle in handles {
            for (rel, stored) in handle.join().expect("vault scan thread") {
                out.insert(rel, stored);
            }
        }
    });
    out
}

fn scan(root: &Path) -> (HashMap<String, StoredEntry>, HashMap<String, DirCache>) {
    let mut files = Vec::new();
    let mut dirs = HashMap::new();
    walk(root, root, &mut files, &mut dirs);
    (read_entries(root, &files), dirs)
}

fn locate(start: &str, fallback: &str) -> VaultLocation {
    let path = PathBuf::from(start);
    let (mut root, vault) = find_root(&path);
    if !vault && !fallback.is_empty() {
        let folder = PathBuf::from(fallback);
        if folder.is_dir() {
            root = folder;
        }
    }
    VaultLocation {
        root: root.to_string_lossy().into_owned(),
        vault,
    }
}

fn index(start: &str, fallback: &str) -> Result<VaultIndex, String> {
    let path = PathBuf::from(start);
    if !path.exists() {
        return Err(format!("no file or folder at {start}"));
    }
    let location = locate(start, fallback);
    let root = PathBuf::from(&location.root);
    let vault = location.vault;
    // The watcher starts before the scan, so a note changed while the index is
    // built is not missed, and it is ready when `index` returns.
    let dirty = Arc::new(Mutex::new(WatchDirty::default()));
    let watcher = match start_watcher(&root, &dirty) {
        Ok(watcher) => Some(watcher),
        Err(_) => {
            // Without events, the first refresh falls back to a full scan.
            dirty.lock().unwrap_or_else(|e| e.into_inner()).rescan = true;
            None
        }
    };
    let (entries, dirs) = scan(&root);
    // The subscription's own events, and files it reports while the scan
    // reads them, need no work. A path whose note changed after the scan read
    // it, or that is new, stays for the first refresh.
    if watcher.is_some() {
        let mut dirty = dirty.lock().unwrap_or_else(|e| e.into_inner());
        dirty.paths.retain(|path| {
            let rel = relative_dir(&root, path);
            if rel.is_empty() || dirs.contains_key(&rel) {
                return false;
            }
            match entries.get(&rel) {
                Some(stored) => match std::fs::metadata(path) {
                    Ok(meta) => {
                        let mtime_ms = meta
                            .modified()
                            .ok()
                            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                            .map(|duration| duration.as_secs_f64() * 1000.0)
                            .unwrap_or(0.0);
                        stored.mtime_ms != mtime_ms || stored.size != meta.len() as f64
                    }
                    Err(_) => true,
                },
                None => std::fs::metadata(path).is_ok(),
            }
        });
    }
    let id = next_id();
    let attachment = if vault {
        attachment_folder(&root)
    } else {
        String::new()
    };
    let snapshot = snapshot(&id, start, &root, vault, &attachment, entries.values());
    let lookup = build_lookup(&entries);
    let candidates = build_candidates(&entries);
    indexes().lock().unwrap_or_else(|e| e.into_inner()).insert(
        id,
        Index {
            root: root.to_string_lossy().into_owned(),
            attachment,
            entries,
            lookup,
            candidates,
            dirs,
            watcher,
            dirty,
            metadata_calls: Arc::new(AtomicU64::new(0)),
            wait_for_events: true,
        },
    );
    Ok(snapshot)
}

fn snapshot<'a>(
    id: &str,
    start: &str,
    root: &Path,
    vault: bool,
    attachment: &str,
    entries: impl Iterator<Item = &'a StoredEntry>,
) -> VaultIndex {
    let mut list: Vec<VaultEntry> = entries.map(|e| e.entry.clone()).collect();
    list.sort_by(|a, b| a.rel.cmp(&b.rel));
    VaultIndex {
        id: id.to_owned(),
        start: start.to_owned(),
        root: root.to_string_lossy().into_owned(),
        vault,
        attachment_folder: attachment.to_owned(),
        entries: list,
    }
}

fn refresh(id: &str) -> Result<VaultRefresh, String> {
    // Drain the watcher without holding the index for the watcher's quiet
    // moment: other calls (backlinks, resolve, unlinked) must not queue behind
    // a refresh that is merely waiting for an event.
    let (root, dirty, mut paths, mut rescan, wait, watcher_present) = {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(state) = state.get(id) else {
            return Err(format!("no vault index {id}"));
        };
        let mut dirty = state.dirty.lock().unwrap_or_else(|e| e.into_inner());
        let paths: Vec<PathBuf> = dirty.paths.drain().collect();
        let rescan = dirty.rescan;
        dirty.rescan = false;
        (
            PathBuf::from(&state.root),
            Arc::clone(&state.dirty),
            paths,
            rescan,
            state.wait_for_events,
            state.watcher.is_some(),
        )
    };
    if wait && !rescan && watcher_present {
        // With no event yet, wait up to the refresh budget for one. With an
        // event already queued, keep a short window open for a write made just
        // before this call, so it is not missed by the next drain.
        let empty = paths.is_empty();
        let deadline = Instant::now() + Duration::from_millis(if empty { 900 } else { 300 });
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(2));
            let mut dirty = dirty.lock().unwrap_or_else(|e| e.into_inner());
            paths.extend(dirty.paths.drain());
            rescan |= dirty.rescan;
            dirty.rescan = false;
            if rescan || (empty && !paths.is_empty()) {
                break;
            }
        }
    }

    let mut all = indexes().lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = all.get_mut(id) else {
        return Err(format!("no vault index {id}"));
    };
    // Events that arrived while the lock was free are part of this refresh.
    {
        let mut dirty = state.dirty.lock().unwrap_or_else(|e| e.into_inner());
        paths.extend(dirty.paths.drain());
        rescan |= dirty.rescan;
        dirty.rescan = false;
    }
    state.wait_for_events = !paths.is_empty() || rescan;
    if rescan || state.watcher.is_none() {
        if !root.is_dir() {
            return Ok(VaultRefresh {
                entries: Vec::new(),
                removed: Vec::new(),
                missing: true,
            });
        }
        // A new watcher is active during the scan; events it records are kept
        // for the next refresh instead of clearing a change that raced us.
        let replacement = {
            let dirty = Arc::clone(&state.dirty);
            start_watcher(&root, &dirty).ok()
        };
        let result = full_refresh(state, &root);
        state.watcher = replacement;
        return Ok(result);
    }
    if paths.is_empty() {
        return Ok(VaultRefresh {
            entries: Vec::new(),
            removed: Vec::new(),
            missing: false,
        });
    }

    let mut added_files: Vec<PathBuf> = Vec::new();
    let mut removed_rels: Vec<String> = Vec::new();
    let mut edited: Vec<String> = Vec::new();
    let mut app_json = false;
    for path in paths {
        process_watch_path(
            state,
            &root,
            &path,
            &mut added_files,
            &mut removed_rels,
            &mut edited,
            &mut app_json,
        );
    }
    added_files.sort();
    added_files.dedup();
    removed_rels.sort();
    removed_rels.dedup();
    edited.sort();
    edited.dedup();
    for rel in &removed_rels {
        if let Some(old) = state.entries.remove(rel) {
            remove_candidates(&mut state.candidates, rel, &old.links);
        }
    }

    let mut changed: Vec<VaultEntry> = Vec::new();
    let mut changed_rels: Vec<String> = Vec::new();
    for path in added_files {
        let rel = relative_dir(&root, &path);
        if state.entries.contains_key(&rel) {
            continue;
        }
        let (entry, mtime_ms, size, links, link_spans, meta) = entry_of(&root, &path);
        changed.push(entry.clone());
        changed_rels.push(rel.clone());
        add_candidates(&mut state.candidates, &rel, &links);
        state.entries.insert(
            rel,
            StoredEntry {
                entry,
                mtime_ms,
                size,
                links,
                link_spans,
                headings: meta.headings,
                blocks: meta.blocks,
                tags: meta.tags,
            },
        );
    }

    for rel in edited {
        let Some(old) = state.entries.remove(&rel) else {
            continue;
        };
        remove_candidates(&mut state.candidates, &rel, &old.links);
        let path = PathBuf::from(&old.entry.path);
        let (entry, mtime_ms, size, links, link_spans, meta) = entry_of(&root, &path);
        changed.push(entry.clone());
        changed_rels.push(rel.clone());
        add_candidates(&mut state.candidates, &rel, &links);
        state.entries.insert(
            rel,
            StoredEntry {
                entry,
                mtime_ms,
                size,
                links,
                link_spans,
                headings: meta.headings,
                blocks: meta.blocks,
                tags: meta.tags,
            },
        );
    }

    if app_json {
        state.attachment = attachment_folder(&root);
    }

    if !changed_rels.is_empty() || !removed_rels.is_empty() {
        state.lookup = build_lookup(&state.entries);
    }
    changed.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok(VaultRefresh {
        entries: changed,
        removed: removed_rels,
        missing: false,
    })
}

fn process_watch_path(
    state: &mut Index,
    root: &Path,
    path: &Path,
    added: &mut Vec<PathBuf>,
    removed: &mut Vec<String>,
    edited: &mut Vec<String>,
    app_json: &mut bool,
) {
    let Ok(relative) = path.strip_prefix(root) else {
        return;
    };
    let rel = relative.to_string_lossy().replace('\\', "/");
    if rel.is_empty() {
        return;
    }
    if rel == ".obsidian/app.json" {
        *app_json = true;
        return;
    }
    if rel
        .split('/')
        .any(|part| matches!(part, ".git" | ".obsidian" | ".trash" | "node_modules"))
    {
        return;
    }
    let meta = {
        state.metadata_calls.fetch_add(1, Ordering::Relaxed);
        std::fs::metadata(path).ok()
    };
    match meta {
        Some(meta) if meta.is_file() => {
            if let Some(stored) = state.entries.get(&rel) {
                let mtime_ms = meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|duration| duration.as_secs_f64() * 1000.0)
                    .unwrap_or(0.0);
                if stored.mtime_ms != mtime_ms || stored.size != meta.len() as f64 {
                    edited.push(rel);
                }
            } else {
                added.push(path.to_path_buf());
            }
        }
        Some(meta) if meta.is_dir() => {
            // A new folder: its subtree is part of the change. A folder the
            // index already knows reports its own files separately.
            if !state.dirs.contains_key(&rel) {
                let mut files = Vec::new();
                walk(root, path, &mut files, &mut state.dirs);
                for file in files {
                    let file_rel = relative_dir(root, &file);
                    if !state.entries.contains_key(&file_rel) {
                        added.push(file);
                    }
                }
            }
        }
        _ => {
            if state.entries.contains_key(&rel) {
                removed.push(rel);
            } else if state.dirs.contains_key(&rel)
                || state
                    .entries
                    .keys()
                    .any(|entry| entry.starts_with(&format!("{rel}/")))
            {
                removed.extend(remove_dir_subtree(state, &rel));
            }
        }
    }
}

fn full_refresh(state: &mut Index, root: &Path) -> VaultRefresh {
    let old = std::mem::take(&mut state.entries);
    let (entries, dirs) = scan(root);
    let mut changed = Vec::new();
    for (rel, next) in &entries {
        match old.get(rel) {
            Some(previous) if previous.mtime_ms == next.mtime_ms && previous.size == next.size => {}
            _ => changed.push(next.entry.clone()),
        }
    }
    let removed: Vec<String> = old
        .keys()
        .filter(|rel| !entries.contains_key(*rel))
        .cloned()
        .collect();
    state.entries = entries;
    state.dirs = dirs;
    state.attachment = attachment_folder(root);
    state.lookup = build_lookup(&state.entries);
    state.candidates = build_candidates(&state.entries);
    changed.sort_by(|a, b| a.rel.cmp(&b.rel));
    VaultRefresh {
        entries: changed,
        removed,
        missing: false,
    }
}

fn remove_dir_subtree(state: &mut Index, rel: &str) -> Vec<String> {
    let prefix = format!("{rel}/");
    let entries: Vec<String> = state
        .entries
        .keys()
        .filter(|entry| entry.starts_with(&prefix))
        .cloned()
        .collect();
    for entry in &entries {
        if let Some(stored) = state.entries.remove(entry) {
            // Its refs must leave the reverse index before the entry is gone.
            remove_candidates(&mut state.candidates, entry, &stored.links);
        }
    }
    let dirs: Vec<String> = state
        .dirs
        .keys()
        .filter(|dir| *dir == rel || dir.starts_with(&prefix))
        .cloned()
        .collect();
    for dir in dirs {
        state.dirs.remove(&dir);
    }
    entries
}

fn push_entry(map: &mut HashMap<String, Vec<VaultEntry>>, key: String, entry: &VaultEntry) {
    map.entry(key).or_default().push(entry.clone());
}

fn build_lookup(entries: &HashMap<String, StoredEntry>) -> Lookup {
    let mut sorted: Vec<&StoredEntry> = entries.values().collect();
    sorted.sort_by(|a, b| a.entry.rel.cmp(&b.entry.rel));
    let mut lookup = Lookup::default();
    for stored in sorted {
        let entry = &stored.entry;
        let rel = entry.rel.to_lowercase();
        lookup.files_by_rel.insert(rel.clone(), entry.clone());
        push_entry(&mut lookup.files_by_name, entry.name.to_lowercase(), entry);
        if entry.note {
            lookup.notes_by_rel.insert(rel.clone(), entry.clone());
            lookup.notes_by_rel.insert(note_stem(&rel), entry.clone());
            push_entry(&mut lookup.notes_by_stem, entry.base.to_lowercase(), entry);
            for alias in &entry.aliases {
                push_entry(&mut lookup.notes_by_alias, alias.to_lowercase(), entry);
            }
        }
    }
    lookup
}

fn folder_of_rel(rel: &str) -> &str {
    rel.rsplit_once('/').map(|(folder, _)| folder).unwrap_or("")
}

fn note_stem(name: &str) -> String {
    let lower = name.to_lowercase();
    lower
        .strip_suffix(".markdown")
        .or_else(|| lower.strip_suffix(".md"))
        .unwrap_or(&lower)
        .to_owned()
}

fn nearer(a: &VaultEntry, b: &VaultEntry) -> bool {
    let depth = |rel: &str| rel.split('/').count();
    depth(&a.rel) < depth(&b.rel) || (depth(&a.rel) == depth(&b.rel) && a.rel.len() <= b.rel.len())
}

fn choose(candidates: &[VaultEntry], folder: &str) -> Option<VaultEntry> {
    if candidates.is_empty() {
        return None;
    }
    let same: Vec<&VaultEntry> = candidates
        .iter()
        .filter(|e| folder_of_rel(&e.rel) == folder)
        .collect();
    let pool: Vec<&VaultEntry> = if same.is_empty() {
        candidates.iter().collect()
    } else {
        same
    };
    let mut best = pool[0];
    for entry in &pool[1..] {
        if nearer(entry, best) {
            best = entry;
        }
    }
    Some(best.clone())
}

fn resolve_entry(lookup: &Lookup, name: &str, from: &str, notes_only: bool) -> Option<VaultEntry> {
    let clean = name.trim().trim_start_matches('/').replace('\\', "/");
    if clean.is_empty() {
        return None;
    }
    let folder = folder_of_rel(from);
    let lower = clean.to_lowercase();
    if clean.contains('/') {
        if notes_only {
            let direct = lookup
                .notes_by_rel
                .get(&lower)
                .or_else(|| lookup.notes_by_rel.get(lower.trim_end_matches(".md")))
                .or_else(|| lookup.notes_by_rel.get(&format!("{lower}.md")));
            if let Some(entry) = direct {
                return Some(entry.clone());
            }
        } else {
            let direct = lookup
                .files_by_rel
                .get(&lower)
                .or_else(|| lookup.files_by_rel.get(&format!("{lower}.md")));
            if let Some(entry) = direct {
                return Some(entry.clone());
            }
        }
    }
    if notes_only {
        let stem = note_stem(&lower);
        let stemmed = lookup
            .notes_by_stem
            .get(&stem)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        // A name written with its suffix is that file's, not the other kind's.
        let suffixed: Vec<VaultEntry> = stemmed
            .iter()
            .filter(|entry| stem != lower && entry.name.to_lowercase() == lower)
            .cloned()
            .collect();
        let aliased = |alias: &str| {
            let notes = lookup.notes_by_alias.get(alias);
            choose(notes.map(Vec::as_slice).unwrap_or(&[]), folder)
        };
        choose(&suffixed, folder)
            .or_else(|| choose(stemmed, folder))
            .or_else(|| aliased(&lower))
            .or_else(|| aliased(&stem))
    } else {
        choose(
            lookup
                .files_by_name
                .get(&lower)
                .map(Vec::as_slice)
                .unwrap_or(&[]),
            folder,
        )
        .or_else(|| {
            choose(
                lookup
                    .notes_by_stem
                    .get(&note_stem(&lower))
                    .map(Vec::as_slice)
                    .unwrap_or(&[]),
                folder,
            )
        })
    }
}

fn resolve_attachment(
    lookup: &Lookup,
    attachment: &str,
    name: &str,
    from: &str,
) -> Option<VaultEntry> {
    let clean = name.trim().replace('\\', "/");
    if !attachment.is_empty() && !clean.contains('/') {
        let rel = format!("{attachment}/{clean}").to_lowercase();
        let preferred = lookup
            .files_by_rel
            .get(&rel)
            .or_else(|| lookup.files_by_rel.get(&format!("{rel}.md")));
        if let Some(entry) = preferred {
            return Some(entry.clone());
        }
    }
    resolve_entry(lookup, name, from, false)
}

fn path_key(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

/// Whether the vault has an index `id`.
fn with_index<T>(id: &str, f: impl FnOnce(&Index) -> T) -> Result<T, String> {
    let all = indexes();
    let state = all.lock().unwrap_or_else(|e| e.into_inner());
    let index = state.get(id).ok_or_else(|| "no vault index".to_owned())?;
    Ok(f(index))
}

fn anchors(id: &str, path: &str) -> Result<Vec<VaultAnchor>, String> {
    with_index(id, |index| {
        let rel = rel_from_root(&index.root, path);
        let Some(stored) = index.entries.get(&rel) else {
            return Vec::new();
        };
        let mut out: Vec<VaultAnchor> = stored
            .headings
            .iter()
            .map(|heading| VaultAnchor {
                label: heading.clone(),
                block: false,
            })
            .collect();
        for block in &stored.blocks {
            out.push(VaultAnchor {
                label: block.clone(),
                block: true,
            });
        }
        out
    })
}

/// `rel` without its `.md`/`.markdown`, for a wikilink's path form.
fn rel_stem(rel: &str) -> String {
    let lower = rel.replace('\\', "/");
    let cut = if lower.to_lowercase().ends_with(".markdown") {
        9
    } else if lower.to_lowercase().ends_with(".md") {
        3
    } else {
        0
    };
    lower[..lower.len().saturating_sub(cut)].to_owned()
}

fn recent_rank(recent: &[String], rel: &str) -> Option<usize> {
    recent.iter().position(|r| r == rel)
}

fn suggest(
    id: &str,
    kind: &str,
    query: &str,
    limit: usize,
    recent: &[String],
) -> Result<Vec<VaultSuggestion>, String> {
    with_index(id, |index| {
        let recent_rel: Vec<String> = recent
            .iter()
            .map(|path| rel_from_root(&index.root, path))
            .collect();
        let mut note_names: HashMap<String, usize> = HashMap::new();
        if kind == "note" || kind == "path" {
            for stored in index.entries.values() {
                if stored.entry.note {
                    *note_names.entry(stored.entry.base.to_lowercase()).or_insert(0) += 1;
                }
            }
        }
        // The texts nucleo matches, each owned by the entry it describes.
        let mut texts: Vec<String> = Vec::new();
        let mut owners: Vec<usize> = Vec::new();
        let mut entries: Vec<&StoredEntry> = Vec::new();
        for stored in index.entries.values() {
            let entry = &stored.entry;
            let include = match kind {
                "note" => entry.note,
                "attachment" => !entry.note,
                "path" => true,
                _ => false,
            };
            if !include {
                continue;
            }
            let owner = entries.len();
            entries.push(stored);
            if kind == "path" {
                texts.push(entry.rel.clone());
                owners.push(owner);
                continue;
            }
            if entry.note {
                texts.push(entry.base.clone());
                owners.push(owner);
                for alias in &entry.aliases {
                    if alias.trim().is_empty() {
                        continue;
                    }
                    texts.push(alias.clone());
                    owners.push(owner);
                }
            } else {
                texts.push(entry.name.clone());
                owners.push(owner);
                texts.push(entry.rel.clone());
                owners.push(owner);
            }
        }
        if kind == "tag" {
            let mut counts: HashMap<String, u32> = HashMap::new();
            for stored in index.entries.values() {
                for tag in &stored.tags {
                    *counts.entry(tag.clone()).or_insert(0) += 1;
                }
            }
            let mut tags: Vec<(String, u32)> = counts.into_iter().collect();
            tags.sort_by(|a, b| a.0.cmp(&b.0));
            texts = tags.iter().map(|(tag, _)| tag.clone()).collect();
            let mut out: Vec<VaultSuggestion> = Vec::new();
            let ranked = if query.trim().is_empty() {
                (0..texts.len()).map(|index| (0usize, index, 0u32)).collect::<Vec<_>>()
            } else {
                rank_texts(&texts, query, limit * 8)
                    .into_iter()
                    .map(|r| (0usize, r.index, r.score))
                    .collect()
            };
            for (_owner, at, score) in ranked.into_iter().take(limit) {
                let (tag, count) = &tags[at];
                out.push(VaultSuggestion {
                    label: format!("#{tag}"),
                    insert_text: tag.clone(),
                    filter_text: tag.clone(),
                    detail: Some(format!("{} notes", count)),
                    kind: "tag".to_owned(),
                    score: f64::from(score),
                });
            }
            return out;
        }
        if texts.is_empty() {
            return Vec::new();
        }
        let mut best: HashMap<usize, (u32, usize)> = HashMap::new();
        if query.trim().is_empty() {
            for (owner, stored) in entries.iter().enumerate() {
                let rank = recent_rank(&recent_rel, &stored.entry.rel).unwrap_or(usize::MAX);
                best.insert(owner, (0, rank));
            }
        } else {
            for ranked in rank_texts(&texts, query, limit * 8) {
                let owner = owners[ranked.index];
                let entry = best.entry(owner).or_insert((0, usize::MAX));
                if ranked.score > entry.0 {
                    entry.0 = ranked.score;
                }
            }
        }
        let mut out: Vec<VaultSuggestion> = best
            .into_iter()
            .map(|(owner, (score, rank))| {
                let stored = entries[owner];
                let entry = &stored.entry;
                let recent_bonus = if rank == usize::MAX { 0.0 } else { 10_000.0 - rank as f64 };
                let insert_text = if kind == "path" {
                    entry.rel.clone()
                } else if entry.note {
                    let count = note_names
                        .get(&entry.base.to_lowercase())
                        .copied()
                        .unwrap_or(1);
                    if count > 1 {
                        rel_stem(&entry.rel)
                    } else {
                        entry.base.clone()
                    }
                } else {
                    entry.name.clone()
                };
                VaultSuggestion {
                    label: if kind == "path" { entry.rel.clone() } else { entry.base.clone() },
                    filter_text: if entry.note {
                        format!("{} {} {}", entry.base, entry.aliases.join(" "), entry.rel)
                    } else {
                        format!("{} {}", entry.name, entry.rel)
                    },
                    insert_text,
                    detail: Some(entry.rel.clone()),
                    kind: if entry.note {
                        if kind == "path" { "path".to_owned() } else { "note".to_owned() }
                    } else if kind == "path" {
                        "path".to_owned()
                    } else {
                        "attachment".to_owned()
                    },
                    score: f64::from(score) + recent_bonus,
                }
            })
            .collect();
        // Recent notes first when the query is empty, else the best matches;
        // equal scores keep the shorter name first, then the alphabet.
        out.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.label.len().cmp(&b.label.len()))
                .then_with(|| a.label.cmp(&b.label))
        });
        out.truncate(limit);
        out
    })
}

fn link_count_in(index: &Index, old_rel: &str) -> u32 {
    let Some(old) = index.entries.get(old_rel) else {
        return 0;
    };
    let old_abs = path_key(&old.entry.path);
    let mut count = 0;
    for (rel, stored) in &index.entries {
        if rel == old_rel {
            continue;
        }
        count += stored
            .links
            .iter()
            .filter(|link| {
                resolve_raw(link, &index.lookup, &index.attachment, rel)
                    .map(|path| path_key(&path) == old_abs)
                    .unwrap_or(false)
            })
            .count() as u32;
    }
    count
}

/// The path of `to_rel` from `from_rel`'s folder, for a standard Markdown link.
fn relative_link(from_rel: &str, to_rel: &str) -> String {
    let mut from: Vec<&str> = from_rel.split('/').collect();
    from.pop();
    let to: Vec<&str> = to_rel.split('/').collect();
    let mut common = 0;
    while common < from.len() && common + 1 < to.len() && from[common] == to[common] {
        common += 1;
    }
    let mut out = "../".repeat(from.len() - common);
    out.push_str(&to[common..].join("/"));
    out
}

/// `text` with every link to the old note pointing at the new one: wikilinks,
/// embeds, inline Markdown links and reference definitions. Returns the text
/// and how many links changed.
fn rewrite_links(
    text: &str,
    root: &Path,
    rel: &str,
    old_rel: &str,
    new_rel: &str,
    new_base: &str,
    lookup: &Lookup,
    attachment: &str,
) -> (String, u32) {
    let visible = mask_code_comments(text);
    let old_abs = path_key(&root.join(old_rel).to_string_lossy());
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    for cap in wiki_re().captures_iter(&visible) {
        let Some(name) = cap.get(2) else { continue };
        let raw = &text[name.start()..name.end()];
        let clean = raw.trim().trim_start_matches('/');
        if clean.is_empty() {
            continue;
        }
        // A link is updated only when it resolved to this note: `[[Note]]`
        // in another folder may name that folder's note.
        let link = RawLink {
            at: 0,
            line: 0,
            start: 0,
            end: 0,
            key: String::new(),
            target: RawTarget::Wiki(raw.to_owned()),
            anchor: None,
            excerpt: String::new(),
        };
        let resolved = resolve_raw(&link, lookup, attachment, rel).map(|path| path_key(&path));
        if resolved.as_deref() != Some(&old_abs) {
            continue;
        }
        let next = if raw.contains('/') { rel_stem(new_rel) } else { new_base.to_owned() };
        if next != raw.trim() {
            edits.push((name.start(), name.end(), next));
        }
    }
    let old_abs = path_key(&root.join(old_rel).to_string_lossy());
    for link in inline_links(&visible) {
        let destination = link.destination;
        let raw = &text[destination.clone()];
        let Some(parsed) = parse_markdown_destination(raw) else { continue };
        let Some(path) = markdown_target(root, rel, &parsed.target) else { continue };
        if path_key(&path) != old_abs {
            continue;
        }
        let Some((start, end, next)) = rewritten_destination(raw, rel, new_rel) else {
            continue;
        };
        edits.push((destination.start + start, destination.start + end, next));
    }
    for cap in reference_def_re().captures_iter(&visible) {
        let Some(destination) = cap.get(2) else { continue };
        let raw = &text[destination.start()..destination.end()];
        let Some(parsed) = parse_markdown_destination(raw) else { continue };
        let Some(path) = markdown_target(root, rel, &parsed.target) else { continue };
        if path_key(&path) != old_abs {
            continue;
        }
        let Some((start, end, next)) = rewritten_destination(raw, rel, new_rel) else {
            continue;
        };
        edits.push((destination.start() + start, destination.start() + end, next));
    }
    if edits.is_empty() {
        return (text.to_owned(), 0);
    }
    edits.sort_by_key(|(start, _, _)| *start);
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    let mut count = 0;
    for (start, end, next) in edits {
        if start < at {
            continue;
        }
        out.push_str(&text[at..start]);
        out.push_str(&next);
        at = end;
        count += 1;
    }
    out.push_str(&text[at..]);
    (out, count)
}

fn collect_link_updates(
    id: &str,
    from_rel: &str,
    to_rel: &str,
) -> Result<Vec<(std::path::PathBuf, String, u32)>, String> {
    let all = indexes();
    let state = all.lock().unwrap_or_else(|e| e.into_inner());
    let index = state.get(id).ok_or_else(|| "no vault index".to_owned())?;
    let root = PathBuf::from(&index.root);
    let old_rel = rel_from_root(&index.root, from_rel);
    let new_rel = rel_from_root(&index.root, to_rel);
    let Some(old) = index.entries.get(&old_rel) else {
        return Ok(Vec::new());
    };
    let old_abs = path_key(&old.entry.path);
    let new_name = new_rel.rsplit('/').next().unwrap_or(&new_rel);
    let new_base = new_name
        .strip_suffix(".md")
        .or_else(|| new_name.strip_suffix(".markdown"))
        .unwrap_or(new_name)
        .to_owned();
    let mut updates: Vec<(std::path::PathBuf, String, u32)> = Vec::new();
    for (rel, stored) in &index.entries {
        if rel == &old_rel {
            continue;
        }
        let points = stored.links.iter().any(|link| {
            resolve_raw(link, &index.lookup, &index.attachment, rel)
                .map(|path| path_key(&path) == old_abs)
                .unwrap_or(false)
        });
        if !points {
            continue;
        }
        let path = Path::new(&stored.entry.path);
        let text = read_text(path);
        let (next, count) = rewrite_links(
            &text,
            &root,
            rel,
            &old_rel,
            &new_rel,
            &new_base,
            &index.lookup,
            &index.attachment,
        );
        if count > 0 {
            updates.push((path.to_path_buf(), next, count));
        }
    }
    Ok(updates)
}

fn write_updates(updates: Vec<(std::path::PathBuf, String, u32)>) -> VaultLinkUpdate {
    let mut files = 0;
    let mut links = 0;
    for (path, text, count) in updates {
        if std::fs::write(&path, text).is_ok() {
            files += 1;
            links += count;
        }
    }
    VaultLinkUpdate { files, links }
}

fn rename_links(id: &str, from_rel: &str, to_rel: &str) -> Result<VaultLinkUpdate, String> {
    let updates = collect_link_updates(id, from_rel, to_rel)?;
    Ok(write_updates(updates))
}

fn link_plans() -> &'static Mutex<HashMap<String, Vec<(std::path::PathBuf, String, u32)>>> {
    static PLANS: OnceLock<Mutex<HashMap<String, Vec<(std::path::PathBuf, String, u32)>>>> =
        OnceLock::new();
    PLANS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_plan_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("links-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn prepare_rename_links(id: &str, from_rel: &str, to_rel: &str) -> Result<VaultLinkPlan, String> {
    let updates = collect_link_updates(id, from_rel, to_rel)?;
    let files = updates.len() as u32;
    let links = updates.iter().map(|(_, _, count)| *count).sum();
    let plan = next_plan_id();
    link_plans()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(plan.clone(), updates);
    Ok(VaultLinkPlan { id: plan, files, links })
}

fn apply_rename_links(plan: &str) -> Result<VaultLinkUpdate, String> {
    let updates = link_plans()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(plan)
        .ok_or_else(|| "no link plan".to_owned())?;
    Ok(write_updates(updates))
}

/// Where a new destination replaces the old one in `raw`, and what it becomes.
/// Only the destination changes: `<...>`, a title and the fragment stay as
/// they were written. A bare destination that was percent-encoded stays so;
/// one that gains spaces or an unmatched parenthesis otherwise is written in
/// `<...>`.
fn rewritten_destination(
    raw: &str,
    rel: &str,
    new_rel: &str,
) -> Option<(usize, usize, String)> {
    let destination = parse_markdown_destination(raw)?;
    let written = &raw[destination.start..destination.end];
    let (old_path, anchor) = written.split_at(written.find('#').unwrap_or(written.len()));
    let mut path = relative_link(rel, new_rel);
    if !destination.angled && percent_decode(old_path) != old_path {
        path = percent_encode(&path);
    }
    let next = format!("{path}{anchor}");
    // The fragment is as it was, so only the path can newly need brackets.
    let unbracketed = path.chars().any(char::is_whitespace) || !balanced_parentheses(&path);
    let replacement = if !destination.angled && unbracketed {
        format!("<{}>", next)
    } else {
        next
    };
    Some((destination.start, destination.end, replacement))
}

fn rel_from_root(root: &str, path: &str) -> String {
    Path::new(path)
        .strip_prefix(Path::new(root))
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| path.replace('\\', "/"))
}

fn add_candidates(map: &mut HashMap<String, Vec<CandidateRef>>, rel: &str, links: &[RawLink]) {
    let mut keys = HashSet::new();
    for (index, link) in links.iter().enumerate() {
        map.entry(link.key.clone()).or_default().push(CandidateRef {
            rel: rel.to_owned(),
            index,
            line: link.line,
            start: link.start,
        });
        keys.insert(link.key.as_str());
    }
    for key in keys {
        if let Some(list) = map.get_mut(key) {
            list.sort_unstable_by(|a, b| {
                a.rel
                    .cmp(&b.rel)
                    .then(a.line.cmp(&b.line))
                    .then(a.start.cmp(&b.start))
            });
        }
    }
}

fn remove_candidates(map: &mut HashMap<String, Vec<CandidateRef>>, rel: &str, links: &[RawLink]) {
    for (index, link) in links.iter().enumerate() {
        let empty = if let Some(list) = map.get_mut(&link.key) {
            list.retain(|candidate| !(candidate.rel == rel && candidate.index == index));
            list.is_empty()
        } else {
            false
        };
        if empty {
            map.remove(&link.key);
        }
    }
}

fn build_candidates(entries: &HashMap<String, StoredEntry>) -> HashMap<String, Vec<CandidateRef>> {
    let mut map: HashMap<String, Vec<CandidateRef>> = HashMap::new();
    for (rel, stored) in entries {
        for (index, link) in stored.links.iter().enumerate() {
            map.entry(link.key.clone()).or_default().push(CandidateRef {
                rel: rel.clone(),
                index,
                line: link.line,
                start: link.start,
            });
        }
    }
    for list in map.values_mut() {
        list.sort_unstable_by(|a, b| {
            a.rel
                .cmp(&b.rel)
                .then(a.line.cmp(&b.line))
                .then(a.start.cmp(&b.start))
        });
    }
    map
}

fn target_keys(entry: &VaultEntry) -> Vec<String> {
    let mut keys = HashSet::new();
    let rel = entry.rel.to_lowercase();
    keys.insert(format!("self:{rel}"));
    keys.insert(rel.clone());
    let stem = note_stem(&rel);
    keys.insert(stem.clone());
    keys.insert(entry.name.to_lowercase());
    keys.insert(entry.base.to_lowercase());
    for alias in &entry.aliases {
        keys.insert(alias.to_lowercase());
    }
    keys.insert(format!("md:{}", path_key(&entry.path)));
    let mut keys: Vec<String> = keys.into_iter().filter(|key| !key.is_empty()).collect();
    keys.sort();
    keys
}

fn resolve_raw(link: &RawLink, lookup: &Lookup, attachment: &str, from: &str) -> Option<String> {
    match &link.target {
        RawTarget::Markdown(path) => Some(path.clone()),
        RawTarget::Wiki(name) => {
            if name.trim().is_empty() {
                Some(from.to_owned())
            } else {
                resolve_entry(lookup, name, from, true).map(|entry| entry.path)
            }
        }
        RawTarget::Embed(name) => {
            resolve_attachment(lookup, attachment, name, from).map(|entry| entry.path)
        }
    }
}

/// What the links of `text`, the note at `rel` under `root`, name: each once,
/// in the order the text has them.
fn written_links(text: &str, root: &Path, rel: &str) -> Vec<VaultWritten> {
    let (mut links, _) = parse_links(text, root, rel);
    links.sort_by_key(|link| link.at);
    let root = root.to_string_lossy();
    let mut seen = HashSet::new();
    let mut written = Vec::new();
    for link in links {
        let (name, markdown) = match link.target {
            RawTarget::Wiki(name) | RawTarget::Embed(name) => (name.trim().to_owned(), false),
            RawTarget::Markdown(path) => (rel_from_root(&root, &path), true),
        };
        // `[[#Heading]]` names no other note.
        if !name.is_empty() && seen.insert((markdown, name.to_lowercase())) {
            written.push(VaultWritten { name, markdown });
        }
    }
    written
}

/// The notes of the index `id` that `text`, the note at `path`, links to.
fn outgoing(id: &str, path: &str, text: &str) -> Result<Vec<String>, String> {
    let root = with_index(id, |index| index.root.clone())?;
    let from = rel_from_root(&root, path);
    // Parsed outside the lock, which the UI thread's lookups wait for.
    let written = written_links(text, Path::new(&root), &from);
    with_index(id, |index| {
        let mut seen = HashSet::new();
        written
            .into_iter()
            .filter_map(|link| {
                if link.markdown {
                    // The very file, as the Markdown view opens it.
                    index
                        .lookup
                        .files_by_rel
                        .get(&link.name.to_lowercase())
                        .filter(|entry| entry.note)
                        .map(|entry| entry.path.clone())
                } else {
                    resolve_entry(&index.lookup, &link.name, &from, true).map(|entry| entry.path)
                }
            })
            .filter(|found| found != path && seen.insert(found.clone()))
            .collect()
    })
}

fn backlinks(id: &str, path: &str) -> Result<Vec<VaultBacklink>, String> {
    let all = indexes();
    let state = all.lock().unwrap_or_else(|e| e.into_inner());
    let Some(index) = state.get(id) else {
        return Err(format!("no vault index {id}"));
    };
    let target_rel = rel_from_root(&index.root, path);
    let Some(target) = index.entries.get(&target_rel).or_else(|| {
        index
            .lookup
            .files_by_rel
            .get(&target_rel.to_lowercase())
            .and_then(|entry| index.entries.get(&entry.rel))
    }) else {
        return Ok(Vec::new());
    };
    if !target.entry.note {
        return Ok(Vec::new());
    }
    let target_path = path_key(&target.entry.path);
    let keys = target_keys(&target.entry);
    let mut out = Vec::new();
    for key in keys {
        let Some(list) = index.candidates.get(&key) else {
            continue;
        };
        out.reserve(list.len());
        // Links with the same key and kind from one folder resolve the same
        // way: a note with 20,000 backlinks pays for a handful of resolutions,
        // not 20,000. A wikilink and an embed of the same name are different.
        let mut resolves: HashMap<(&str, u8), bool> = HashMap::new();
        for candidate in list {
            if candidate.rel == target_rel {
                continue;
            }
            let Some(source) = index.entries.get(&candidate.rel) else {
                continue;
            };
            let Some(link) = source.links.get(candidate.index) else {
                continue;
            };
            let folder = folder_of_rel(&candidate.rel);
            let kind = match link.target {
                RawTarget::Wiki(_) => 0,
                RawTarget::Embed(_) => 1,
                RawTarget::Markdown(_) => 2,
            };
            let matches = match resolves.get(&(folder, kind)) {
                Some(matches) => *matches,
                None => {
                    let found = resolve_raw(link, &index.lookup, &index.attachment, &candidate.rel)
                        .is_some_and(|found| path_key(&found) == target_path);
                    resolves.insert((folder, kind), found);
                    found
                }
            };
            if !matches {
                continue;
            }
            out.push(VaultBacklink {
                path: source.entry.path.clone(),
                rel: source.entry.rel.clone(),
                name: source.entry.name.clone(),
                line: link.line,
                excerpt: link.excerpt.clone(),
                match_start: link.start,
                match_end: link.end,
                kind: match link.target {
                    RawTarget::Wiki(_) => "wikilink",
                    RawTarget::Embed(_) => "embed",
                    RawTarget::Markdown(_) => "markdown",
                }
                .to_owned(),
                anchor: link.anchor.clone(),
            });
        }
    }
    out.sort_unstable_by(|a, b| {
        a.rel
            .cmp(&b.rel)
            .then(a.line.cmp(&b.line))
            .then(a.match_start.cmp(&b.match_start))
    });
    out.dedup_by(|a, b| a.rel == b.rel && a.line == b.line && a.match_start == b.match_start);
    Ok(out)
}

fn unlinked(id: &str, path: &str) -> Result<Vec<VaultMention>, String> {
    let target_rel = {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(id) else {
            return Err(format!("no vault index {id}"));
        };
        rel_from_root(&index.root, path)
    };
    let (files, names) = {
        let all = indexes();
        let state = all.lock().unwrap_or_else(|e| e.into_inner());
        let Some(index) = state.get(id) else {
            return Err(format!("no vault index {id}"));
        };
        let Some(target) = index.entries.get(&target_rel) else {
            return Ok(Vec::new());
        };
        let mut names = vec![target.entry.base.to_lowercase()];
        names.extend(
            target
                .entry
                .aliases
                .iter()
                .map(|alias| alias.to_lowercase()),
        );
        names.retain(|name| !name.trim().is_empty());
        // A longer alias wins over a name that begins it: `Aliased Note`
        // highlights as a whole, not merely `Aliased`.
        names.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        names.dedup();
        let files: Vec<(String, String, Vec<(u32, u32)>)> = index
            .entries
            .values()
            .filter(|stored| stored.entry.note && stored.entry.rel != target_rel)
            .map(|stored| {
                (
                    stored.entry.rel.clone(),
                    stored.entry.path.clone(),
                    stored.link_spans.clone(),
                )
            })
            .collect();
        (files, names)
    };
    if names.is_empty() {
        return Ok(Vec::new());
    }
    let pattern = names
        .iter()
        .map(|name| regex::escape(name))
        .collect::<Vec<_>>()
        .join("|");
    let re = RegexBuilder::new(&pattern)
        .case_insensitive(true)
        .unicode(true)
        .build()
        .map_err(|e| e.to_string())?;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8);
    let chunk = files.len().div_ceil(threads).max(1);
    let mut out = Vec::new();
    std::thread::scope(|scope| {
        let handles: Vec<_> = files
            .chunks(chunk)
            .map(|part| {
                let re = &re;
                scope.spawn(move || {
                    let mut found = Vec::new();
                    for (rel, abs, spans) in part {
                        let text = match std::fs::read(abs) {
                            Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
                            Err(_) => continue,
                        };
                        let mut visible = mask_code_comments(&text).into_bytes();
                        let limit = visible.len();
                        for (start, end) in spans {
                            blank(&mut visible, *start as usize, (*end as usize).min(limit));
                        }
                        let visible = String::from_utf8_lossy(&visible);
                        let lines = line_spans(&text);
                        for m in re.find_iter(&visible) {
                            if !whole_word(&text, m.start(), m.end()) {
                                continue;
                            }
                            let (start, end, excerpt) =
                                excerpt_of(&text, &lines, m.start(), m.end());
                            let name = Path::new(abs)
                                .file_name()
                                .map(|n| n.to_string_lossy().into_owned())
                                .unwrap_or_default();
                            let line = line_at(&lines, m.start());
                            found.push(VaultMention {
                                path: abs.clone(),
                                rel: rel.clone(),
                                name,
                                line,
                                excerpt,
                                match_start: start,
                                match_end: end,
                            });
                        }
                    }
                    found
                })
            })
            .collect();
        for handle in handles {
            if let Ok(found) = handle.join() {
                out.extend(found);
            }
        }
    });
    out.sort_unstable_by(|a, b| {
        a.rel
            .cmp(&b.rel)
            .then(a.line.cmp(&b.line))
            .then(a.match_start.cmp(&b.match_start))
    });
    out.dedup_by(|a, b| a.rel == b.rel && a.line == b.line && a.match_start == b.match_start);
    Ok(out)
}

fn whole_word(text: &str, start: usize, end: usize) -> bool {
    let word = |c: char| c.is_alphanumeric() || c == '_';
    let before = text[..start].chars().next_back();
    let after = text[end..].chars().next();
    !before.is_some_and(word) && !after.is_some_and(word)
}

// --- Link parsing ---------------------------------------------------------

fn wiki_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(!)?\[\[([^\]|#\n]*)(?:#([^\]|\n]*))?(?:\|([^\]\n]*))?\]\]")
            .expect("wiki regex")
    })
}

/// An inline link or image up to its destination: `[text](`.
fn link_open_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(!)?\[[^\]\n]*\]\(").expect("markdown link regex"))
}

/// How deep parentheses nest in a destination, as cmark has it. It also keeps
/// a line of unclosed links from being read to its end once for each.
const MAX_PARENTHESES: usize = 32;

/// An inline link or image: its bytes, and those between its parentheses.
struct InlineLink {
    start: usize,
    end: usize,
    image: bool,
    destination: std::ops::Range<usize>,
}

fn inline_links(text: &str) -> Vec<InlineLink> {
    let mut links = Vec::new();
    let mut at = 0;
    while let Some(cap) = link_open_re().captures_at(text, at) {
        let open = cap.get(0).expect("whole link opening");
        at = open.end();
        if let Some(close) = closing_parenthesis(text, open.end()) {
            links.push(InlineLink {
                start: open.start(),
                end: close + 1,
                image: cap.get(1).is_some(),
                destination: open.end()..close,
            });
            at = close + 1;
        }
    }
    links
}

/// Where the `)` closing a destination that starts at `from` is, on the same
/// line. Parentheses in it balance; `<...>` and a quoted title hold any.
fn closing_parenthesis(text: &str, from: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut depth = 0;
    let mut at = from;
    while at < bytes.len() {
        match bytes[at] {
            b'\n' => return None,
            b'(' if depth == MAX_PARENTHESES => return None,
            b'(' => depth += 1,
            b')' if depth == 0 => return Some(at),
            b')' => depth -= 1,
            b'<' if depth == 0 => {
                let end = bytes[at + 1..].iter().position(|b| matches!(b, b'<' | b'>' | b'\n'));
                if let Some(end) = end.filter(|&end| bytes[at + 1 + end] == b'>') {
                    at += end + 1;
                }
            }
            b' ' | b'\t' if depth == 0 => {
                if let Some(close) = after_title(bytes, at + 1) {
                    return Some(close);
                }
            }
            _ => {}
        }
        at += 1;
    }
    None
}

/// The `)` right after a quoted title that starts at `from`.
fn after_title(bytes: &[u8], from: usize) -> Option<usize> {
    let quote = *bytes.get(from).filter(|b| matches!(b, b'"' | b'\''))?;
    let length = bytes[from + 1..].iter().position(|&b| b == quote || b == b'\n')?;
    let mut at = from + 1 + length;
    if bytes[at] != quote {
        return None;
    }
    at += 1;
    while matches!(bytes.get(at), Some(b' ' | b'\t')) {
        at += 1;
    }
    (bytes.get(at) == Some(&b')')).then_some(at)
}

fn reference_def_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)^ {0,3}\[([^\]\n]+)\]:[ \t]*(.*)$").expect("reference definition regex")
    })
}

fn reference_use_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(!)?\[([^\]\n]+)\]\[([^\]\n]*)\]").expect("reference use regex"))
}

fn shortcut_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(!)?\[([^\[\]\n]+)\]").expect("shortcut reference regex"))
}

fn parse_links(text: &str, root: &Path, rel: &str) -> (Vec<RawLink>, Vec<(u32, u32)>) {
    let visible = mask_code_comments(text);
    let lines = line_spans(text);
    let mut links = Vec::new();
    let mut spans = Vec::new();
    let mut definitions: HashMap<String, String> = HashMap::new();
    for cap in reference_def_re().captures_iter(&visible) {
        let whole = cap.get(0).expect("whole definition");
        let label = cap[1].trim().to_lowercase();
        if let Some(destination) = parse_markdown_destination(&cap[2]) {
            definitions.insert(label, destination.target);
        }
        spans.push((whole.start() as u32, whole.end() as u32));
    }
    for cap in wiki_re().captures_iter(&visible) {
        let whole = cap.get(0).expect("whole wiki link");
        spans.push((whole.start() as u32, whole.end() as u32));
        let embed = cap.get(1).is_some();
        let name = cap.get(2).map(|m| m.as_str()).unwrap_or("").to_owned();
        let anchor = cap
            .get(3)
            .map(|m| m.as_str())
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        let clean = name.trim().trim_start_matches('/').replace('\\', "/");
        let key = if clean.is_empty() {
            format!("self:{}", rel.to_lowercase())
        } else {
            clean.to_lowercase()
        };
        let target = if embed {
            RawTarget::Embed(name)
        } else {
            RawTarget::Wiki(name)
        };
        let (start, end, excerpt) = excerpt_of(text, &lines, whole.start(), whole.end());
        links.push(RawLink {
            at: whole.start(),
            line: line_at(&lines, whole.start()),
            start,
            end,
            key,
            target,
            anchor,
            excerpt,
        });
    }
    for link in inline_links(&visible) {
        spans.push((link.start as u32, link.end as u32));
        // An image is not a link to a note.
        if link.image {
            continue;
        }
        let Some(destination) = parse_markdown_destination(&visible[link.destination]) else {
            continue;
        };
        let Some(path) = markdown_target(root, rel, &destination.target) else {
            continue;
        };
        if !is_note_path(&path) {
            continue;
        }
        let (start, end, excerpt) = excerpt_of(text, &lines, link.start, link.end);
        let key = format!("md:{}", path_key(&path));
        links.push(RawLink {
            at: link.start,
            line: line_at(&lines, link.start),
            start,
            end,
            key,
            target: RawTarget::Markdown(path),
            anchor: destination_anchor(&destination.target),
            excerpt,
        });
    }
    for cap in reference_use_re().captures_iter(&visible) {
        let whole = cap.get(0).expect("whole reference link");
        spans.push((whole.start() as u32, whole.end() as u32));
        if cap.get(1).is_some() {
            continue;
        }
        let label = if cap[3].trim().is_empty() {
            &cap[2]
        } else {
            &cap[3]
        };
        let Some(destination) = definitions.get(&label.trim().to_lowercase()) else {
            continue;
        };
        let Some(path) = markdown_target(root, rel, destination) else {
            continue;
        };
        if !is_note_path(&path) {
            continue;
        }
        let (start, end, excerpt) = excerpt_of(text, &lines, whole.start(), whole.end());
        let key = format!("md:{}", path_key(&path));
        links.push(RawLink {
            at: whole.start(),
            line: line_at(&lines, whole.start()),
            start,
            end,
            key,
            target: RawTarget::Markdown(path),
            anchor: destination_anchor(destination),
            excerpt,
        });
    }
    // A shortcut reference is `[Label]` with a definition `[label]: target`.
    // The same brackets are part of inline, full and collapsed references and
    // of definitions, so those are skipped by what comes next.
    let visible_bytes = visible.as_bytes();
    for cap in shortcut_re().captures_iter(&visible) {
        let whole = cap.get(0).expect("whole shortcut reference");
        let label = cap[2].trim().to_lowercase();
        let Some(destination) = definitions.get(&label) else {
            continue;
        };
        let before = whole
            .start()
            .checked_sub(1)
            .and_then(|i| visible_bytes.get(i))
            .copied();
        let after = visible_bytes.get(whole.end()).copied();
        if before == Some(b'[')
            || before == Some(b']')
            || after == Some(b']')
            || after == Some(b'[')
            || after == Some(b'(')
            || after == Some(b':')
        {
            continue;
        }
        spans.push((whole.start() as u32, whole.end() as u32));
        // An image reference is not a link to a note.
        if cap.get(1).is_some() {
            continue;
        }
        let Some(path) = markdown_target(root, rel, destination) else {
            continue;
        };
        if !is_note_path(&path) {
            continue;
        }
        let (start, end, excerpt) = excerpt_of(text, &lines, whole.start(), whole.end());
        let key = format!("md:{}", path_key(&path));
        links.push(RawLink {
            at: whole.start(),
            line: line_at(&lines, whole.start()),
            start,
            end,
            key,
            target: RawTarget::Markdown(path),
            anchor: destination_anchor(destination),
            excerpt,
        });
    }
    (links, spans)
}

fn is_note_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

fn destination_anchor(destination: &str) -> Option<String> {
    let t = destination.trim();
    let hash = t.find('#')?;
    let anchor = &t[hash + 1..];
    let end = anchor.find('?').unwrap_or(anchor.len());
    let anchor = percent_decode(&anchor[..end]);
    if anchor.is_empty() {
        None
    } else {
        Some(anchor)
    }
}

/// A standard Markdown destination, read as CommonMark and Obsidian write
/// it: `<...>` holds a destination with spaces, or a bare destination ends
/// where its optional title begins. Obsidian also writes a path with spaces
/// without brackets, so a bare destination keeps them when no title follows.
#[derive(Clone, Debug, PartialEq)]
struct MarkdownDestination {
    /// Where the destination starts in the text it was parsed from.
    start: usize,
    /// Where it ends, before a closing bracket and any title.
    end: usize,
    /// The destination itself, with `<...>` stripped and escapes decoded.
    target: String,
    /// Whether it was written in `<...>`.
    angled: bool,
}

fn parse_markdown_destination(raw: &str) -> Option<MarkdownDestination> {
    let lead = raw.len() - raw.trim_start().len();
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    if let Some(rest) = text.strip_prefix('<') {
        let close = rest.find('>')?;
        let target = &rest[..close];
        if target.is_empty() {
            return None;
        }
        return Some(MarkdownDestination {
            start: lead + 1,
            end: lead + 1 + close,
            target: percent_decode(target),
            angled: true,
        });
    }
    let end = bare_destination_end(text);
    if end == 0 {
        return None;
    }
    Some(MarkdownDestination {
        start: lead,
        end: lead + end,
        target: percent_decode(&text[..end]),
        angled: false,
    })
}

fn bare_destination_end(text: &str) -> usize {
    if let Some(space) = text.find(char::is_whitespace) {
        let rest = text[space..].trim_start();
        if rest.is_empty() || is_title(rest) {
            return space;
        }
        if let Some(title) = title_start(text) {
            return text[..title].trim_end().len();
        }
    }
    text.trim_end().len()
}

fn title_start(text: &str) -> Option<usize> {
    let mut after_space = false;
    for (at, c) in text.char_indices() {
        if after_space && is_title(&text[at..]) {
            return Some(at);
        }
        after_space = c.is_whitespace();
    }
    None
}

fn is_title(text: &str) -> bool {
    let text = text.trim_end();
    let Some(open) = text.chars().next() else {
        return false;
    };
    let close = match open {
        '"' => '"',
        '\'' => '\'',
        '(' => ')',
        _ => return false,
    };
    let Some(inner) = text[open.len_utf8()..].strip_suffix(close) else {
        return false;
    };
    // A title holds its own delimiters only escaped, so `(Old) Note (2)` and
    // `"big" Note "v2"` are parts of a path.
    let mut escaped = false;
    for c in inner.chars() {
        if !escaped && (c == open || c == close) {
            return false;
        }
        escaped = !escaped && c == '\\';
    }
    !escaped
}

fn markdown_target(root: &Path, from_rel: &str, destination: &str) -> Option<String> {
    if destination.starts_with('#') {
        return None;
    }
    let scheme = destination.find(':');
    let slash = destination.find('/');
    if let Some(colon) = scheme {
        if slash.map_or(true, |slash| colon < slash) {
            return None;
        }
    }
    let hash = destination.find('#').unwrap_or(destination.len());
    let query = destination.find('?').unwrap_or(destination.len());
    let end = hash.min(query);
    let target = &destination[..end];
    if target.is_empty() || target.starts_with("//") {
        return None;
    }
    let base = if target.starts_with('/') {
        root.to_path_buf()
    } else {
        root.join(folder_of_rel(from_rel))
    };
    let joined = base.join(target.trim_start_matches('/'));
    let normalized = normalize_path(&joined);
    if !normalized.starts_with(root) {
        return None;
    }
    Some(normalized.to_string_lossy().into_owned())
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Encodes what would end or change a bare destination.
fn percent_encode(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    let unbalanced = !balanced_parentheses(path);
    for c in path.chars() {
        match c {
            ' ' | '\t' | '%' | '#' | '?' | '<' | '>' => out.push_str(&format!("%{:02X}", c as u32)),
            '(' | ')' if unbalanced => out.push_str(&format!("%{:02X}", c as u32)),
            _ => out.push(c),
        }
    }
    out
}

fn balanced_parentheses(text: &str) -> bool {
    let mut depth = 0u32;
    for c in text.chars() {
        match c {
            '(' => depth += 1,
            ')' if depth == 0 => return false,
            ')' => depth -= 1,
            _ => {}
        }
    }
    depth == 0
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| match b {
                b'0'..=b'9' => Some(b - b'0'),
                b'a'..=b'f' => Some(b - b'a' + 10),
                b'A'..=b'F' => Some(b - b'A' + 10),
                _ => None,
            };
            if let (Some(high), Some(low)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push(high * 16 + low);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// --- Text masking and line excerpts --------------------------------------

fn blank(bytes: &mut [u8], from: usize, to: usize) {
    for byte in bytes.iter_mut().take(to).skip(from) {
        if *byte != b'\n' && *byte != b'\r' {
            *byte = b' ';
        }
    }
}

/// The byte offsets where each line starts and ends (without its line ending).
fn line_spans(text: &str) -> Vec<(usize, usize)> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    for (i, byte) in bytes.iter().enumerate() {
        if *byte == b'\n' {
            let mut end = i;
            if end > start && bytes[end - 1] == b'\r' {
                end -= 1;
            }
            out.push((start, end));
            start = i + 1;
        }
    }
    let mut end = bytes.len();
    if end > start && bytes[end - 1] == b'\r' {
        end -= 1;
    }
    out.push((start, end));
    out
}

fn line_at(lines: &[(usize, usize)], offset: usize) -> u32 {
    lines
        .partition_point(|(start, _)| *start <= offset)
        .saturating_sub(1) as u32
}

fn utf16_len(text: &str) -> u32 {
    text.encode_utf16().count() as u32
}

/// The excerpt of the line around `start..end`, trimmed, with the span's
/// offsets in it.
fn excerpt_of(
    text: &str,
    lines: &[(usize, usize)],
    start: usize,
    end: usize,
) -> (u32, u32, String) {
    let index = line_at(lines, start) as usize;
    let (line_start, line_end) = lines.get(index).copied().unwrap_or((start, text.len()));
    let mut from = line_start;
    let mut to = line_end;
    while from < to && text.as_bytes()[from].is_ascii_whitespace() {
        from += 1;
    }
    while to > from && text.as_bytes()[to - 1].is_ascii_whitespace() {
        to -= 1;
    }
    let span_start = start.clamp(from, to);
    let span_end = end.clamp(span_start, to);
    let excerpt = text[from..to].to_owned();
    (
        utf16_len(&text[from..span_start]),
        utf16_len(&text[from..span_end]),
        excerpt,
    )
}

/// `text` with fenced code, inline code and `%%comments%%` blanked, keeping
/// every offset and line break where it was.
fn mask_code_comments(text: &str) -> String {
    let mut out = text.as_bytes().to_vec();
    let lines = line_spans(text);
    let mut fence: Option<(u8, usize)> = None;
    let mut comment = false;
    let mut indented = false;
    // An indented line after a paragraph is the paragraph's continuation, not code.
    let mut paragraph = false;
    for (start, end) in lines {
        let line = &text[start..end];
        let blank_line = line.trim().is_empty();
        if let Some((ch, length)) = fence {
            blank(&mut out, start, end);
            if closes_fence(line, ch, length) {
                fence = None;
            }
            continue;
        }
        if !comment {
            if let Some(open) = fence_open(line) {
                fence = Some(open);
                blank(&mut out, start, end);
                paragraph = false;
                continue;
            }
            if indented {
                if blank_line || indent_width(line) >= 4 {
                    blank(&mut out, start, end);
                    if !blank_line {
                        paragraph = false;
                    }
                    continue;
                }
                indented = false;
            } else if !paragraph && !blank_line && indent_width(line) >= 4 {
                // Four columns at the start of a block is an indented code block.
                indented = true;
                blank(&mut out, start, end);
                paragraph = false;
                continue;
            }
        }
        let bytes = line.as_bytes();
        let mut k = 0;
        while k < bytes.len() {
            if comment {
                if let Some(pos) = line[k..].find("%%") {
                    let close = k + pos + 2;
                    blank(&mut out, start + k, start + close);
                    k = close;
                    comment = false;
                } else {
                    blank(&mut out, start + k, end);
                    k = bytes.len();
                }
            } else if bytes[k] == b'%' && k + 1 < bytes.len() && bytes[k + 1] == b'%' {
                comment = true;
                if let Some(pos) = line[k + 2..].find("%%") {
                    let close = k + 2 + pos + 2;
                    blank(&mut out, start + k, start + close);
                    k = close;
                    comment = false;
                } else {
                    blank(&mut out, start + k, end);
                    k = bytes.len();
                }
            } else if bytes[k] == b'`' {
                let mut n = 1;
                while k + n < bytes.len() && bytes[k + n] == b'`' {
                    n += 1;
                }
                let run = &line[k..k + n];
                if let Some(pos) = line[k + n..].find(run) {
                    let close = k + n + pos + n;
                    blank(&mut out, start + k, start + close);
                    k = close;
                } else {
                    blank(&mut out, start + k, end);
                    k = bytes.len();
                }
            } else {
                k += 1;
            }
        }
        if blank_line {
            paragraph = false;
        } else {
            paragraph = !comment && !is_block_start(line);
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_owned())
}

fn indent_width(line: &str) -> usize {
    let mut width = 0;
    for c in line.chars() {
        match c {
            ' ' => width += 1,
            '\t' => width += 4 - (width % 4),
            _ => break,
        }
    }
    width
}

/// Whether a line starts a Markdown block that an indented code block may
/// follow without being part of a paragraph.
fn is_block_start(line: &str) -> bool {
    let text = line.trim_start();
    if text.starts_with('#') || text.starts_with('>') {
        return true;
    }
    // A list marker leaves its following indented lines as the item's
    // content, not as an indented code block.
    if text.len() >= 3
        && text
            .chars()
            .all(|c| matches!(c, '-' | '*' | '_' | ' ' | '\t'))
    {
        return true;
    }
    false
}

fn fence_open(line: &str) -> Option<(u8, usize)> {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let ch = *bytes.first()?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let mut length = 0;
    while length < bytes.len() && bytes[length] == ch {
        length += 1;
    }
    if length < 3 {
        return None;
    }
    if ch == b'`' && trimmed[length..].contains('`') {
        return None;
    }
    Some((ch, length))
}

fn closes_fence(line: &str, ch: u8, length: usize) -> bool {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return false;
    }
    let bytes = trimmed.as_bytes();
    let mut run = 0;
    while run < bytes.len() && bytes[run] == ch {
        run += 1;
    }
    run >= length && trimmed[run..].trim().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aliases_from_front_matter() {
        assert_eq!(
            parse_aliases("---\naliases: [One, Two]\n---\n"),
            vec!["One", "Two"]
        );
        assert_eq!(parse_aliases("---\nalias: Solo\n---\n"), vec!["Solo"]);
        assert_eq!(
            parse_aliases("---\naliases:\n  - A\n  - \"B\"\n---\n"),
            vec!["A", "B"]
        );
        assert_eq!(
            parse_aliases("pre\n---\naliases: [X]\n---\n"),
            Vec::<String>::new()
        );
        assert_eq!(
            parse_aliases("+++\naliases = [X]\n+++\n"),
            Vec::<String>::new()
        );
    }

    #[test]
    fn links_are_found_outside_code_and_comments() {
        let text = "[[Note]] ![[image.png]] [Other](Other.md)\n\n`[[Code]]` %% [[Hidden]] %%\n\n```\n[[Fenced]]\n```\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        let targets: Vec<&str> = links
            .iter()
            .map(|link| match &link.target {
                RawTarget::Wiki(name) | RawTarget::Embed(name) => name.as_str(),
                RawTarget::Markdown(path) => path.as_str(),
            })
            .collect();
        assert_eq!(targets, vec!["Note", "image.png", "/vault/Other.md"]);
    }

    #[test]
    fn mentions_skip_code_and_links() {
        let text = "Note here.\n\n`Note` and [[Note]].\n\n```\nNote\n```\n\n[Note](Note.md)\n";
        let visible = mask_code_comments(text);
        let (_, spans) = parse_links(text, Path::new("/vault"), "Other.md");
        let mut bytes = visible.into_bytes();
        for (start, end) in spans {
            blank(&mut bytes, start as usize, end as usize);
        }
        let visible = String::from_utf8(bytes).expect("utf8");
        assert!(visible.contains("Note here."));
        assert!(!visible.contains("`Note`"));
        assert!(!visible.contains("[[Note]]"));
        assert!(!visible.contains("[Note](Note.md)"));
    }

    #[test]
    fn indented_code_is_masked() {
        let text = "Text.\n\n    [[Note]]\n    Note\n\nAfter.\n";
        let (links, spans) = parse_links(text, Path::new("/vault"), "Home.md");
        assert!(links.is_empty());
        assert_eq!(spans.len(), 0);
        let visible = mask_code_comments(text);
        assert!(!visible.contains("[[Note]]"));
        assert!(!visible.contains("    Note"));
        assert!(visible.contains("After."));
    }

    #[test]
    fn list_item_continuation_is_not_indented_code() {
        let text = "- item\n    [[Note]] and Note\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        assert_eq!(links.len(), 1);
        assert!(mask_code_comments(text).contains("    [[Note]] and Note"));
    }

    #[test]
    fn shortcut_reference_links_are_found() {
        let text = "[Target] and [target].\n\n[target]: Target.md\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        assert_eq!(links.len(), 2);
        assert!(links.iter().all(|link| {
            matches!(&link.target, RawTarget::Markdown(path) if path == "/vault/Target.md")
        }));
        // The second does not become a shortcut by itself, and the definition is not a link.
        let text = "[text][target]\n\n[target]: Target.md\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        assert_eq!(links.len(), 1);
    }

    #[test]
    fn angled_and_titled_links_are_indexed_and_rewritten() {
        let text = "[a](<Old Note.md>)\n[b](Old Note.md \"title\")\n[c](<Old Note.md> 'title')\n[d][old]\n\n[old]: <Old Note.md> \"t\"\n";
        let root = Path::new("/vault");
        let (links, _) = parse_links(text, root, "Home.md");
        assert_eq!(links.len(), 4);
        assert!(links.iter().all(|link| {
            matches!(&link.target, RawTarget::Markdown(path) if path == "/vault/Old Note.md")
        }));

        let (next, count) = rewrite_links(
            text,
            root,
            "Home.md",
            "Old Note.md",
            "New Note.md",
            "New Note",
            &Lookup::default(),
            "",
        );
        assert_eq!(count, 4);
        assert_eq!(
            next,
            "[a](<New Note.md>)\n[b](<New Note.md> \"title\")\n[c](<New Note.md> 'title')\n[d][old]\n\n[old]: <New Note.md> \"t\"\n"
        );
    }

    /// `text` after `Old.md`-like `from` is renamed to `to`.
    fn renamed(text: &str, from: &str, to: &str) -> (String, u32) {
        let stem = to.trim_end_matches(".md");
        rewrite_links(text, Path::new("/vault"), "Home.md", from, to, stem, &Lookup::default(), "")
    }

    #[test]
    fn destinations_with_balanced_parentheses_are_whole() {
        let text = "[a](Plan(v2).md) [b](Plan(v2).md \"why :(\") [c](<Plan(v2).md>) ([d](Plan(v2).md))\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        assert_eq!(links.len(), 4);
        assert!(links.iter().all(|link| {
            matches!(&link.target, RawTarget::Markdown(path) if path == "/vault/Plan(v2).md")
        }));
        assert_eq!(
            renamed(text, "Plan(v2).md", "Done.md"),
            ("[a](Done.md) [b](Done.md \"why :(\") [c](<Done.md>) ([d](Done.md))\n".to_owned(), 4)
        );
        assert_eq!(renamed("[a](Old.md)", "Old.md", "1).md").0, "[a](<1).md>)");
    }

    #[test]
    fn parentheses_nest_past_three_deep() {
        let name = "a(b(c(d(e))))f.md";
        let text = format!("[x]({name}) ![y]({name}) [z]({name} \":)\")\n");
        let (links, spans) = parse_links(&text, Path::new("/vault"), "Home.md");
        assert_eq!((links.len(), spans.len()), (2, 3));
        assert_eq!(renamed(&text, name, "New.md").0, "[x](New.md) ![y](New.md) [z](New.md \":)\")\n");

        // An unclosed destination is no link, and does not hide the next one.
        let (links, _) = parse_links("[a](b( [c](c.md)\n", Path::new("/vault"), "Home.md");
        assert_eq!(links.len(), 1);
        assert!(inline_links(&"[a](".repeat(100_000)).is_empty());
    }

    #[test]
    fn a_parenthesis_after_a_space_is_a_title_only_when_it_ends_the_destination() {
        for name in ["My (Old) Note.md", "My (Old) Note (2).md", "A \"big\" Note.md"] {
            for title in ["", " (t)", " \"t\""] {
                let text = format!("[a][n]\n\n[n]: {name}{title}\n");
                let (links, _) = parse_links(&text, Path::new("/vault"), "Home.md");
                let path = format!("/vault/{name}");
                assert!(
                    matches!(&links[..], [link] if matches!(&link.target, RawTarget::Markdown(p) if *p == path)),
                    "{text:?}"
                );
                assert_eq!(renamed(&text, name, "New.md").0, format!("[a][n]\n\n[n]: New.md{title}\n"));
            }
        }
    }

    #[test]
    fn a_rewritten_destination_keeps_its_encoding() {
        let text = "[a](Old%20Note.md#My%20Heading)\n[b]: Old%20Note.md#%5Eid\n";
        assert_eq!(
            renamed(text, "Old Note.md", "New.md").0,
            "[a](New.md#My%20Heading)\n[b]: New.md#%5Eid\n"
        );
        assert_eq!(
            renamed(text, "Old Note.md", "A New Note.md").0,
            "[a](A%20New%20Note.md#My%20Heading)\n[b]: A%20New%20Note.md#%5Eid\n"
        );
    }

    #[test]
    fn a_reference_definition_keeps_the_spaces_of_its_path() {
        let text = "[a][n]\n\n[n]: My Old Note.md\n";
        let (links, _) = parse_links(text, Path::new("/vault"), "Home.md");
        assert!(matches!(&links[..], [link] if matches!(&link.target, RawTarget::Markdown(p) if p == "/vault/My Old Note.md")));
        assert_eq!(renamed(text, "My Old Note.md", "New.md").0, "[a][n]\n\n[n]: New.md\n");
    }

    #[test]
    fn headings_are_not_tags() {
        let meta = note_meta("# Title\n## Second ##\n   ### Indented\n#\tTabbed\n# 2024\nBody #real\n");
        assert_eq!(meta.tags, ["real"]);
        assert_eq!(meta.headings.len(), 5);
    }

    #[test]
    fn a_bare_titled_link_keeps_its_title_and_becomes_angled_when_needed() {
        let text = "[read](Old.md \"title\")\n";
        let root = Path::new("/vault");
        let (links, _) = parse_links(text, root, "Home.md");
        assert_eq!(links.len(), 1);

        let (next, count) = rewrite_links(
            text,
            root,
            "Home.md",
            "Old.md",
            "New Note.md",
            "New Note",
            &Lookup::default(),
            "",
        );
        assert_eq!(count, 1);
        assert_eq!(next, "[read](<New Note.md> \"title\")\n");

        let (next, count) = rewrite_links(
            text,
            root,
            "Home.md",
            "Old.md",
            "New.md",
            "New",
            &Lookup::default(),
            "",
        );
        assert_eq!(count, 1);
        assert_eq!(next, "[read](New.md \"title\")\n");
    }

    #[test]
    fn written_links_are_each_listed_once_in_the_texts_order() {
        let text = "[b](../B%20note.md) [[A]] ![[C]] [[a]] [[#Here]]\n\n```\n[[Code]]\n```\n[r][ref]\n\n[ref]: D.markdown\n";
        let written = written_links(text, Path::new("/vault"), "notes/Here.md");
        let names: Vec<(&str, bool)> = written.iter().map(|l| (l.name.as_str(), l.markdown)).collect();
        assert_eq!(
            names,
            [("B note.md", true), ("A", false), ("C", false), ("notes/D.markdown", true)]
        );
    }

    #[test]
    fn the_links_of_a_26_000_line_note_are_read_within_budget() {
        /// Off the UI thread, before the panel lists them.
        const BUDGET: Duration = Duration::from_secs(2);
        let text: String = (0..26_000)
            .map(|i| format!("Line {i} names [[note {i}]] and [one](n/{i}.md).\n"))
            .collect();
        let started = Instant::now();
        let written = written_links(&text, Path::new("/vault"), "Long.md");
        let taken = started.elapsed();
        eprintln!("26,000 lines: {} links read in {taken:?}", written.len());
        // All of them: none is dropped from a long note.
        assert_eq!(written.len(), 52_000);
        assert!(taken < BUDGET, "{taken:?}");
    }

}
