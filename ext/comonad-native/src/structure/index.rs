//! The folder's symbol index: every definition in the files the folder's
//! `.gitignore` keeps, up to a size limit, for Go to Symbol in Folder and for
//! definitions and references by name. It is built once, off the UI thread on
//! all cores, and then follows the filesystem as the vault index does: the
//! watcher's changed paths are re-read before the next answer, never the whole
//! folder again. A branch is indexed from its git objects instead, which do
//! not change.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicUsize, Ordering},
    },
    time::Instant,
};

use ignore::{
    Match, WalkBuilder,
    gitignore::{Gitignore, GitignoreBuilder, gitconfig_excludes_path},
};
use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use nsh_core::prelude::*;

use super::{
    document::Document,
    lang::{self, Lang},
    navigate,
    session::{self, lock},
};
use crate::quick_open::rank_texts;

/// Files larger than this are left out: generated and minified code.
pub const MAX_FILE_BYTES: u64 = 1024 * 1024;
/// The most files indexed.
const MAX_FILES: usize = 100_000;
/// The most references answered.
const MAX_REFERENCES: usize = 500;

/// How an index stands after it was built or brought up to date.
#[derive(Clone, Debug, JsObject)]
pub struct IndexStatus {
    pub files: u32,
    pub symbols: u32,
    /// How long it took, in milliseconds.
    pub ms: f64,
}

/// A definition somewhere in the folder.
#[derive(Clone, Debug, JsObject)]
pub struct SymbolHit {
    pub name: String,
    pub kind: String,
    /// The definition that holds it, if one does.
    pub container: String,
    /// The file, relative to the folder, with "/" separators.
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub end_column: u32,
    /// The matched characters of `name`, in UTF-16 units (a search only).
    pub positions: Vec<u32>,
}

/// One place that reads a name.
#[derive(Clone, Debug, JsObject)]
pub struct ReferenceHit {
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub end_column: u32,
    /// The line, cut to what a list shows.
    pub text: String,
}

/// The references found, and whether the list was cut.
#[derive(Clone, Debug, JsObject)]
pub struct References {
    pub hits: Vec<ReferenceHit>,
    pub truncated: bool,
}

struct Definition {
    name: String,
    kind: &'static str,
    container: String,
    line: u32,
    column: u32,
    end_column: u32,
}

struct FileSymbols {
    path: String,
    group: &'static str,
    /// (size, mtime in nanoseconds), to skip a file that did not change.
    stamp: (u64, u128),
    definitions: Vec<Definition>,
    /// Hashes of the words the file holds, sorted: which files can refer to a name.
    words: Box<[u32]>,
}

/// A note that names a definition in its prose.
#[derive(Clone, Debug, JsObject)]
pub struct NoteMention {
    /// The note, relative to the folder, with "/" separators.
    pub path: String,
    /// The first line naming it, from 0.
    pub line: u32,
    /// The heading that line is under; empty above the first one.
    pub heading: String,
}

/// The most notes a name's mentions list.
const MAX_MENTIONS: usize = 20;

/// Where the files are read from.
enum Source {
    Disk,
    /// A commit, read from git: the object id of each indexed file.
    Commit(HashMap<String, String>),
}

#[derive(Default)]
struct Dirty {
    paths: HashSet<PathBuf>,
    rescan: bool,
}

/// What a search ranks: every definition's name, and where it is.
struct Names {
    names: Vec<String>,
    at: Vec<(Arc<FileSymbols>, u32)>,
}

struct Index {
    root: PathBuf,
    source: Source,
    files: BTreeMap<String, Arc<FileSymbols>>,
    names: Option<Arc<Names>>,
    dirty: Arc<Mutex<Dirty>>,
    _watcher: Option<RecommendedWatcher>,
}

/// The languages whose names mean the same thing to one another.
fn group(lang: &Lang) -> &'static str {
    match lang.id {
        "typescript" | "tsx" | "javascript" => "ecmascript",
        "c" | "cpp" => "c",
        "java" | "kotlin" => "jvm",
        other => other,
    }
}

/// A definition that names something code can refer to.
fn indexed(kind: &str, name: &str) -> bool {
    match kind {
        "key" | "impl" => false,
        "element" => name.contains('#'),
        _ => true,
    }
}

fn hash(word: &str) -> u32 {
    word.bytes()
        .fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

fn words(text: &str) -> Box<[u32]> {
    let mut words: Vec<u32> = text
        .split(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '$' | '-' | '?' | '!' | '#')))
        .flat_map(|w| {
            // `a-b`, `$x` and `x?` are names in some languages and two words in others.
            std::iter::once(w).chain(w.split(['-', '$', '?', '!', '#']).filter(move |p| p.len() != w.len()))
        })
        .filter(|w| !w.is_empty())
        .map(hash)
        .collect();
    words.sort_unstable();
    words.dedup();
    words.into_boxed_slice()
}

fn file_symbols(path: String, lang: &'static Lang, stamp: (u64, u128), bytes: Vec<u8>) -> Option<FileSymbols> {
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return None;
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let words = words(&text);
    let doc = Document::parse(lang, text).ok()?;
    let mut open: Vec<String> = Vec::new();
    let mut definitions = Vec::new();
    for symbol in session::outline_of(&doc) {
        open.truncate(symbol.depth as usize);
        if indexed(&symbol.kind, &symbol.name) {
            let kind = KINDS.iter().copied().find(|&k| k == symbol.kind).unwrap_or("symbol");
            definitions.push(Definition {
                name: symbol.name.clone(),
                kind,
                container: open.last().cloned().unwrap_or_default(),
                line: symbol.line,
                column: symbol.column,
                end_column: symbol.end_column,
            });
        }
        open.push(symbol.name);
    }
    Some(FileSymbols {
        path,
        group: group(lang),
        stamp,
        definitions,
        words,
    })
}

const KINDS: &[&str] = &[
    "module", "class", "struct", "enum", "interface", "trait", "function", "method", "field", "constant",
    "variable", "type", "macro", "selector", "element", "heading",
];

/// Runs `work` over `items` on every core.
fn parallel<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> Option<R> + Sync) -> Vec<R> {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let next = AtomicUsize::new(0);
    let out = Mutex::new(Vec::with_capacity(items.len()));
    std::thread::scope(|scope| {
        for _ in 0..threads.min(items.len()) {
            scope.spawn(|| {
                let mut found = Vec::new();
                while let Some(item) = items.get(next.fetch_add(1, Ordering::Relaxed)) {
                    found.extend(work(item));
                }
                lock(&out).extend(found);
            });
        }
    });
    out.into_inner().unwrap_or_else(|e| e.into_inner())
}

fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?.to_string_lossy().replace('\\', "/");
    (!rel.is_empty()).then_some(rel)
}

/// Walks `root` as `.gitignore` has it. With `only`, the walk goes no further
/// than those paths, their folders and what is under them.
fn walk(root: &Path, only: Option<Arc<Vec<PathBuf>>>) -> Vec<(PathBuf, u64, u128)> {
    let repository = root.ancestors().any(|dir| dir.join(".git").exists());
    let mut builder = WalkBuilder::new(root);
    builder.require_git(false).follow_links(false);
    builder.filter_entry(move |entry| {
        let name = entry.file_name();
        if entry.depth() > 0 && entry.file_type().is_some_and(|t| t.is_dir()) {
            let skipped = name == "node_modules"
                || (!repository && (name == "target" || name == "dist" || name == "build"));
            if skipped {
                return false;
            }
        }
        only.as_ref().is_none_or(|only| {
            only.iter()
                .any(|path| path.starts_with(entry.path()) || entry.path().starts_with(path))
        })
    });
    let mut found = Vec::new();
    for entry in builder.build().flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() > MAX_FILE_BYTES || lang::for_path(&entry.path().to_string_lossy()).is_none() {
            continue;
        }
        found.push((entry.into_path(), meta.len(), mtime(&meta)));
        if found.len() >= MAX_FILES {
            break;
        }
    }
    found
}

fn mtime(meta: &std::fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos())
}

fn read_disk(root: &Path, files: &[(PathBuf, u64, u128)]) -> Vec<FileSymbols> {
    parallel(files, |(path, size, modified)| {
        let lang = lang::for_path(&path.to_string_lossy())?;
        let rel = relative(root, path)?;
        file_symbols(rel, lang, (*size, *modified), std::fs::read(path).ok()?)
    })
}

/// What `git` prints for `args`, run in `folder`.
fn git_output(folder: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let out = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    Ok(out.stdout)
}

/// The rules of one ignore file, for paths under `base` ("" or "dir/").
fn rules(base: String, bytes: &[u8]) -> Option<(String, Gitignore)> {
    let mut builder = GitignoreBuilder::new("");
    for line in String::from_utf8_lossy(bytes).trim_start_matches('\u{feff}').lines() {
        // A pattern that does not compile is passed over, as the walk does.
        let _ = builder.add_line(None, line);
    }
    Some((base, builder.build().ok()?))
}

/// What the walk of a folder leaves out, for a commit: its own ignore files
/// stand in for those on disk. All paths are relative to the repository.
struct Excluded {
    /// The `.ignore` files, then the `.gitignore` files, each set deepest
    /// first, then the repository's and the user's excludes: the first that
    /// says anything about a path decides.
    rules: Vec<(String, Gitignore)>,
}

impl Excluded {
    fn read(folder: &Path, records: &[Record]) -> Result<Excluded, String> {
        let mut found = Vec::new();
        for name in [".ignore", ".gitignore"] {
            let mut files: Vec<(&str, &str)> = records
                .iter()
                .filter_map(|r| {
                    let base = r.path.strip_suffix(name)?;
                    (r.regular && (base.is_empty() || base.ends_with('/'))).then_some((base, r.id.as_str()))
                })
                .collect();
            files.sort_by_key(|(base, _)| std::cmp::Reverse(base.len()));
            found.extend(files);
        }
        let ids: Vec<&str> = found.iter().map(|(_, id)| *id).collect();
        let contents = if ids.is_empty() { Vec::new() } else { blobs(folder, &ids)? };
        let mut all: Vec<(String, Gitignore)> = found
            .iter()
            .zip(contents)
            .filter_map(|((base, _), bytes)| rules((*base).to_owned(), &bytes))
            .collect();
        let exclude = git_output(folder, &["rev-parse", "--git-path", "info/exclude"])?;
        let exclude = folder.join(String::from_utf8_lossy(&exclude).trim_end_matches(['\r', '\n']));
        for path in [Some(exclude), gitconfig_excludes_path()].into_iter().flatten() {
            if let Ok(bytes) = std::fs::read(path) {
                all.extend(rules(String::new(), &bytes));
            }
        }
        Ok(Excluded { rules: all })
    }

    /// Whether the walk would pass over this file or folder itself.
    fn entry(&self, path: &str, is_dir: bool) -> bool {
        let name = path.rsplit('/').next().unwrap_or(path);
        if is_dir && name == "node_modules" {
            return true;
        }
        for (base, rules) in &self.rules {
            let Some(rest) = path.strip_prefix(base.as_str()) else {
                continue;
            };
            match rules.matched(rest, is_dir) {
                Match::Ignore(_) => return true,
                Match::Whitelist(_) => return false,
                Match::None => {}
            }
        }
        name.starts_with('.')
    }

    /// Whether `path`, or a folder that holds it below `prefix` (the folder
    /// opened), is left out.
    fn file(&self, prefix: &str, path: &str) -> bool {
        path.match_indices('/')
            .filter(|(end, _)| *end >= prefix.len())
            .any(|(end, _)| self.entry(&path[..end], true))
            || self.entry(path, false)
    }
}

/// A blob of a commit.
struct Record {
    /// Relative to the repository.
    path: String,
    id: String,
    size: u64,
    /// Not a symbolic link.
    regular: bool,
}

/// The files of commit `rev` in `folder`: (path, object id), those indexable.
fn list_commit(folder: &Path, rev: &str) -> Result<Vec<(String, String)>, String> {
    // Where `folder` is in the repository: the rules above it apply too.
    let prefix = git_output(folder, &["rev-parse", "--show-prefix"])?;
    let prefix = String::from_utf8_lossy(&prefix).trim_end_matches(['\r', '\n']).to_owned();
    let out = git_output(folder, &["ls-tree", "-r", "-l", "-z", "--full-tree", rev])?;
    let records: Vec<Record> = out
        .split(|&b| b == 0)
        .filter_map(|record| {
            let tab = record.iter().position(|&b| b == b'\t')?;
            let header = String::from_utf8_lossy(&record[..tab]);
            let mut fields = header.split_ascii_whitespace();
            let (mode, kind, id, size) = (fields.next()?, fields.next()?, fields.next()?, fields.next()?);
            (kind == "blob").then(|| Record {
                path: String::from_utf8_lossy(&record[tab + 1..]).into_owned(),
                id: id.to_owned(),
                size: size.parse().unwrap_or(u64::MAX),
                regular: mode != "120000",
            })
        })
        .collect();
    let excluded = Excluded::read(folder, &records)?;
    Ok(records
        .into_iter()
        .filter(|r| {
            r.regular
                && r.size <= MAX_FILE_BYTES
                && r.path.starts_with(&prefix)
                && lang::for_path(&r.path).is_some()
                && !excluded.file(&prefix, &r.path)
        })
        .map(|r| (r.path[prefix.len()..].to_owned(), r.id))
        .take(MAX_FILES)
        .collect())
}

/// The contents of the objects `ids` name, in order, through one `git cat-file`.
pub(crate) fn blobs(folder: &Path, ids: &[&str]) -> Result<Vec<Vec<u8>>, String> {
    let mut child = Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Cannot run git: {e}"))?;
    let mut stdin = child.stdin.take().ok_or("no pipe to git")?;
    let input: String = ids.iter().map(|id| format!("{id}\n")).collect();
    // Written from another thread: git answers while it is still being asked.
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let mut reader = BufReader::new(child.stdout.take().ok_or("no pipe from git")?);
    let mut out = Vec::with_capacity(ids.len());
    for _ in ids {
        let mut header = String::new();
        reader.read_line(&mut header).map_err(|e| e.to_string())?;
        let size = header
            .split_ascii_whitespace()
            .nth(2)
            .and_then(|s| s.parse::<usize>().ok());
        let Some(size) = size else {
            out.push(Vec::new());
            continue;
        };
        let mut data = vec![0; size + 1];
        reader.read_exact(&mut data).map_err(|e| e.to_string())?;
        data.pop();
        out.push(data);
    }
    let _ = writer.join();
    let _ = child.wait();
    Ok(out)
}

fn start_watcher(root: &Path, dirty: &Arc<Mutex<Dirty>>) -> Option<RecommendedWatcher> {
    let sink = Arc::clone(dirty);
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let mut state = lock(&sink);
        match result {
            Ok(event) if event.need_rescan() => state.rescan = true,
            Ok(event)
                if event.kind.is_access() || matches!(event.kind, EventKind::Modify(ModifyKind::Metadata(_))) => {}
            Ok(event) => state.paths.extend(event.paths),
            Err(_) => state.rescan = true,
        }
    })
    .ok()?;
    watcher.watch(root, RecursiveMode::Recursive).ok()?;
    Some(watcher)
}

impl Index {
    /// Reads the folder at `root`, or with `rev` that commit of it.
    fn build(root: &str, rev: &str) -> Result<Index, String> {
        // The watcher reports real paths, so the index keeps the real root.
        let root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
        let dirty = Arc::new(Mutex::new(Dirty::default()));
        let mut watcher = None;
        let (source, read) = if rev.is_empty() {
            // Watching from before the walk: a change during it is not lost.
            watcher = start_watcher(&root, &dirty);
            (Source::Disk, read_disk(&root, &walk(&root, None)))
        } else {
            let listed = list_commit(&root, rev)?;
            let mut read = Vec::with_capacity(listed.len());
            for batch in listed.chunks(2000) {
                let ids: Vec<&str> = batch.iter().map(|(_, id)| id.as_str()).collect();
                let files: Vec<(String, Mutex<Vec<u8>>)> = batch
                    .iter()
                    .zip(blobs(&root, &ids)?)
                    .map(|((path, _), data)| (path.clone(), Mutex::new(data)))
                    .collect();
                read.extend(parallel(&files, |(path, data)| {
                    let lang = lang::for_path(path)?;
                    let data = std::mem::take(&mut *lock(data));
                    file_symbols(path.clone(), lang, (0, 0), data)
                }));
            }
            (Source::Commit(listed.into_iter().collect()), read)
        };
        Ok(Index {
            root,
            source,
            files: read.into_iter().map(|f| (f.path.clone(), Arc::new(f))).collect(),
            names: None,
            dirty,
            _watcher: watcher,
        })
    }

    /// Takes in what the watcher saw since the last answer.
    fn refresh(&mut self) {
        let (paths, rescan) = {
            let mut dirty = lock(&self.dirty);
            (
                dirty.paths.drain().collect::<Vec<_>>(),
                std::mem::take(&mut dirty.rescan),
            )
        };
        let inside = |p: &PathBuf| {
            relative(&self.root, p).is_some_and(|rel| !rel.split('/').any(|part| part == ".git" || part == "node_modules"))
        };
        let paths: Vec<PathBuf> = paths.into_iter().filter(|p| inside(p)).collect();
        // A new ignore rule can add or drop any file below it.
        let rescan = rescan || paths.iter().any(|p| p.file_name().is_some_and(|n| n == ".gitignore"));
        if !rescan && paths.is_empty() {
            return;
        }
        // The changed paths' files now, and what was indexed at or under them.
        let only = (!rescan).then(|| Arc::new(paths.clone()));
        let found = walk(&self.root, only);
        let present: HashSet<String> = found.iter().filter_map(|(p, _, _)| relative(&self.root, p)).collect();
        let changed_rels: Vec<String> = paths.iter().filter_map(|p| relative(&self.root, p)).collect();
        let gone: Vec<String> = if rescan {
            self.files.keys().filter(|k| !present.contains(*k)).cloned().collect()
        } else {
            changed_rels
                .iter()
                .flat_map(|rel| {
                    let under = format!("{rel}/");
                    let exact = self.files.contains_key(rel).then(|| rel.clone());
                    self.files
                        .range(under.clone()..)
                        .take_while(move |(k, _)| k.starts_with(&under))
                        .map(|(k, _)| k.clone())
                        .chain(exact)
                        .collect::<Vec<_>>()
                })
                .filter(|k| !present.contains(k))
                .collect()
        };
        let stale: Vec<(PathBuf, u64, u128)> = found
            .into_iter()
            .filter(|(path, size, modified)| {
                relative(&self.root, path)
                    .and_then(|rel| self.files.get(&rel))
                    .is_none_or(|f| f.stamp != (*size, *modified))
            })
            .collect();
        let read = read_disk(&self.root, &stale);
        if gone.is_empty() && read.is_empty() {
            return;
        }
        for rel in gone {
            self.files.remove(&rel);
        }
        for file in read {
            self.files.insert(file.path.clone(), Arc::new(file));
        }
        self.names = None;
    }

    fn names(&mut self) -> Arc<Names> {
        if let Some(names) = &self.names {
            return Arc::clone(names);
        }
        let mut names = Names {
            names: Vec::new(),
            at: Vec::new(),
        };
        for file in self.files.values() {
            for (i, definition) in file.definitions.iter().enumerate() {
                names.names.push(definition.name.clone());
                names.at.push((Arc::clone(file), i as u32));
            }
        }
        let names = Arc::new(names);
        self.names = Some(Arc::clone(&names));
        names
    }

    fn status(&self, started: Instant) -> IndexStatus {
        IndexStatus {
            files: self.files.len() as u32,
            symbols: self.files.values().map(|f| f.definitions.len() as u32).sum(),
            ms: started.elapsed().as_secs_f64() * 1000.0,
        }
    }
}

fn hit(file: &FileSymbols, definition: &Definition, positions: Vec<u32>) -> SymbolHit {
    SymbolHit {
        name: definition.name.clone(),
        kind: definition.kind.to_owned(),
        container: definition.container.clone(),
        path: file.path.clone(),
        line: definition.line,
        column: definition.column,
        end_column: definition.end_column,
        positions,
    }
}

fn search(names: &Names, query: &str, limit: usize) -> Vec<SymbolHit> {
    let at = |index: usize, positions: Vec<u32>| {
        let (file, i) = &names.at[index];
        hit(file, &file.definitions[*i as usize], positions)
    };
    if query.is_empty() {
        return (0..names.at.len().min(limit)).map(|i| at(i, Vec::new())).collect();
    }
    rank_texts(&names.names, query, limit)
        .into_iter()
        .map(|ranked| at(ranked.index, ranked.positions))
        .collect()
}

/// What the open file says about where a name may come from: the words of its
/// imports.
fn import_words(doc: &Document) -> HashSet<String> {
    let mut out = HashSet::new();
    let mut cursor = doc.tree.root_node().walk();
    let mut stack: Vec<_> = doc.tree.root_node().named_children(&mut cursor).collect();
    let mut looked = 0;
    while let Some(node) = stack.pop() {
        looked += 1;
        if looked > 2000 {
            break;
        }
        let kind = node.kind();
        let text = &doc.text[node.byte_range()];
        let imports = ["import", "include", "use_declaration", "using_directive", "namespace_use"]
            .iter()
            .any(|part| kind.contains(part))
            || (text.len() < 300
                && ["require", "source ", "from "].iter().any(|word| text.starts_with(word) || text.contains(" require")));
        if imports {
            out.extend(
                text.split(|c: char| !(c.is_alphanumeric() || c == '_' || c == '-'))
                    .filter(|w| !w.is_empty())
                    .map(str::to_owned),
            );
        } else if matches!(kind, "preproc_ifdef" | "namespace_declaration" | "package_clause") {
            let mut cursor = node.walk();
            stack.extend(node.named_children(&mut cursor));
        }
    }
    out
}

/// The name a file is imported by: its stem, or its folder's for `mod.rs`,
/// `index.ts` and `__init__.py`.
fn module_name(path: &str) -> &str {
    let mut parts = path.rsplit('/');
    let file = parts.next().unwrap_or(path);
    let stem = file.split('.').next().unwrap_or(file);
    if matches!(stem, "mod" | "index" | "__init__" | "lib") {
        parts.next().unwrap_or(stem)
    } else {
        stem
    }
}

fn folder(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

/// The open file as a query sees it: its path in the folder, and its parse
/// (the text in the editor, saved or not).
struct Asked<'a> {
    path: &'a str,
    group: &'static str,
    imports: HashSet<String>,
}

fn score(from: &Asked, file: &FileSymbols, definition: &Definition) -> i32 {
    let mut score = 0;
    if file.path == from.path {
        score += 100;
    }
    if from.imports.contains(module_name(&file.path)) {
        score += 40;
    }
    if folder(&file.path) == folder(from.path) {
        score += 30;
    }
    if definition.kind == "field" {
        score -= 5;
    }
    score
}

/// The definitions of `name`, the likeliest first.
fn definitions_of(files: &[Arc<FileSymbols>], from: &Asked, name: &str) -> Vec<SymbolHit> {
    let mut found: Vec<(i32, SymbolHit)> = files
        .iter()
        .filter(|f| f.group == from.group)
        .flat_map(|file| {
            file.definitions
                .iter()
                .filter(|d| d.name == name || d.name.rsplit(['.', ':']).next() == Some(name))
                .map(|d| (score(from, file, d), hit(file, d, Vec::new())))
        })
        .collect();
    found.sort_by(|(a, x), (b, y)| b.cmp(a).then_with(|| x.path.cmp(&y.path)).then(x.line.cmp(&y.line)));
    found.into_iter().map(|(_, h)| h).collect()
}

fn reference_hits(path: &str, doc: &Document, name: &str) -> Vec<ReferenceHit> {
    navigate::occurrences(doc, name)
        .into_iter()
        .map(|node| {
            let (line, column) = doc.position(node.start_byte());
            let (_, end_column) = doc.position(node.end_byte());
            ReferenceHit {
                path: path.to_owned(),
                line,
                column,
                end_column,
                text: doc.line(line as usize).trim().chars().take(200).collect(),
            }
        })
        .collect()
}

/// The indexes by id; `None` while one is being built.
type Indexes = Mutex<HashMap<String, Arc<Mutex<Option<Index>>>>>;

fn indexes() -> &'static Indexes {
    static INDEXES: OnceLock<Indexes> = OnceLock::new();
    INDEXES.get_or_init(Default::default)
}

/// Runs `answer` on the built index, brought up to date first. Waits for a
/// build still running.
fn with<T>(id: &str, answer: impl FnOnce(&mut Index) -> T) -> Result<T, String> {
    let shared = lock(indexes()).get(id).cloned().ok_or("no symbol index")?;
    let mut index = lock(&shared);
    let index = index.as_mut().ok_or("the symbol index was not built")?;
    index.refresh();
    Ok(answer(index))
}

/// What `session` has open, when it is a file with structure.
fn open_file<T>(session: &str, read: impl FnOnce(&str, &Document) -> T) -> Option<T> {
    let shared = session::session(session)?;
    let session = lock(&shared);
    session.document.as_ref().map(|doc| read(&session.path, doc))
}

/// The files of the index, and the open file's own in place of the saved one.
fn current(index: &Index, path: &str, session: &str) -> (Vec<Arc<FileSymbols>>, Option<HashSet<String>>, &'static str) {
    let open = open_file(session, |_, doc| {
        let file = lang::for_path(path).and_then(|lang| {
            file_symbols(path.to_owned(), lang, (0, 0), doc.text.clone().into_bytes())
        });
        (file, import_words(doc), group(doc.lang))
    });
    let mut files: Vec<Arc<FileSymbols>> = index
        .files
        .values()
        .filter(|f| open.is_none() || f.path != path)
        .cloned()
        .collect();
    match open {
        Some((file, imports, group)) => {
            files.extend(file.map(Arc::new));
            (files, Some(imports), group)
        }
        None => (files, None, lang::for_path(path).map_or("", group)),
    }
}

fn fixture(path: &str) -> Result<(), String> {
    let dir = Path::new(path);
    std::fs::create_dir_all(dir.join("src")).map_err(|e| e.to_string())?;
    let git = |args: &[&str]| -> Result<(), String> {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=Test User", "-c", "user.email=test@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .map_err(|e| format!("Cannot run git: {e}"))?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).into_owned())
        }
    };
    let write = |name: &str, text: &str| {
        std::fs::write(dir.join(name), text).map_err(|e| e.to_string())
    };
    git(&["init", "-q", "-b", "main"])?;
    write("src/lib.rs", "pub fn shared() {}\n")?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "First commit"])?;
    git(&["checkout", "-q", "-b", "feature"])?;
    write("src/feature.rs", "pub fn only_on_feature() {}\n")?;
    write("src/use.rs", "fn call() {\n    only_on_feature();\n}\n")?;
    git(&["add", "."])?;
    git(&["commit", "-q", "-m", "Feature"])?;
    git(&["checkout", "-q", "main"])
}

/// The folder's symbol index, as TSX uses it.
#[module]
pub struct SymbolIndex;

#[module]
impl SymbolIndex {
    /// Indexes the folder at `root` under `id` in the background; with `rev`
    /// (a commit), that commit's files from git instead. Questions asked
    /// meanwhile wait for it.
    pub fn build(id: String, root: String, rev: String) -> Later<IndexStatus> {
        let slot: Arc<Mutex<Option<Index>>> = Arc::default();
        lock(indexes()).insert(id, Arc::clone(&slot));
        Later::new(async move {
            blocking(move || {
                let started = Instant::now();
                let mut slot = lock(&slot);
                let index = Index::build(&root, &rev)?;
                let status = index.status(started);
                *slot = Some(index);
                Ok::<_, String>(status)
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// Brings the index up to date and says how it stands.
    pub fn status(id: String) -> Later<IndexStatus> {
        Later::new(async move {
            blocking(move || {
                let started = Instant::now();
                with(&id, |index| index.status(started))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// The `limit` definitions whose names best match `query`.
    pub fn search(id: String, query: String, limit: u32) -> Later<Vec<SymbolHit>> {
        Later::new(async move {
            blocking(move || {
                let names = with(&id, |index| index.names())?;
                Ok::<_, String>(search(&names, &query, limit as usize))
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// The definitions of `name`, asked from the file at `path` (relative to
    /// the folder), open under `session`: that file first, then those it
    /// imports and its neighbours.
    pub fn definitions(id: String, name: String, path: String, session: String) -> Later<Vec<SymbolHit>> {
        Later::new(async move {
            blocking(move || {
                with(&id, |index| {
                    let (files, imports, group) = current(index, &path, &session);
                    let from = Asked {
                        path: &path,
                        group,
                        imports: imports.unwrap_or_default(),
                    };
                    definitions_of(&files, &from, &name)
                })
            })
            .await
            .map_err(|e| e.to_string())?
        })
    }

    /// Every place in the folder that reads `name`, in the language of the
    /// file at `path`: that file (as it is in `session`) first.
    pub fn references(id: String, name: String, path: String, session: String) -> Later<References> {
        Later::new(async move {
            blocking(move || references(&id, &name, &path, &session))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// The notes that name `name`, by path.
    pub fn mentions(id: String, name: String) -> Later<Vec<NoteMention>> {
        Later::new(async move {
            blocking(move || with(&id, |index| mentions_in(index, &name))?)
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Builds a repository at `path` for the tests, which cannot run git:
    /// `main` holds `src/lib.rs`, and the branch `feature` adds a file that
    /// is in no working tree. `main` stays checked out. Resolves with `path`.
    pub fn fixture(path: String) -> Later<String> {
        Later::new(async move {
            blocking(move || fixture(&path).map(|()| path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Forgets an index.
    pub fn close(id: String) -> Later<()> {
        let removed = lock(indexes()).remove(&id);
        Later::new(async move {
            // Dropping it waits for a build still holding it: off the UI thread.
            blocking(move || drop(removed)).await.map_err(|e| e.to_string())
        })
    }
}

fn references(id: &str, name: &str, path: &str, session: &str) -> Result<References, String> {
    let wanted = hash(name);
    let open = open_file(session, |_, doc| (reference_hits(path, doc, name), group(doc.lang)));
    let group = open
        .as_ref()
        .map(|(_, g)| *g)
        .or_else(|| lang::for_path(path).map(group))
        .unwrap_or_default();
    let (candidates, root, commit) = with(id, |index| {
        let candidates: Vec<String> = index
            .files
            .values()
            .filter(|f| f.group == group && f.words.binary_search(&wanted).is_ok())
            .filter(|f| open.is_none() || f.path != path)
            .map(|f| f.path.clone())
            .collect();
        let commit = match &index.source {
            Source::Disk => None,
            Source::Commit(ids) => Some(
                candidates
                    .iter()
                    .filter_map(|p| ids.get(p).cloned())
                    .collect::<Vec<_>>(),
            ),
        };
        (candidates, index.root.clone(), commit)
    })?;
    let contents: Vec<(String, Mutex<Option<Vec<u8>>>)> = match commit {
        Some(ids) => {
            let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
            candidates
                .into_iter()
                .zip(blobs(&root, &ids)?)
                .map(|(p, data)| (p, Mutex::new(Some(data))))
                .collect()
        }
        None => candidates.into_iter().map(|p| (p, Mutex::new(None))).collect(),
    };
    let mut hits: Vec<ReferenceHit> = parallel(&contents, |(rel, data)| {
        let data = lock(data).take().or_else(|| std::fs::read(root.join(rel)).ok())?;
        let lang = lang::for_path(rel)?;
        let doc = Document::parse(lang, String::from_utf8_lossy(&data).into_owned()).ok()?;
        Some(reference_hits(rel, &doc, name))
    })
    .into_iter()
    .flatten()
    .collect();
    // The open file first, then its neighbours, then the rest by path.
    hits.sort_by(|a, b| {
        (folder(&a.path) != folder(path))
            .cmp(&(folder(&b.path) != folder(path)))
            .then_with(|| a.path.cmp(&b.path))
            .then(a.line.cmp(&b.line))
            .then(a.column.cmp(&b.column))
    });
    let mut all = open.map(|(hits, _)| hits).unwrap_or_default();
    all.extend(hits);
    let truncated = all.len() > MAX_REFERENCES;
    all.truncate(MAX_REFERENCES);
    Ok(References { hits: all, truncated })
}

/// Only the notes whose words hold `name` are read, and no more than are listed
/// need to be: the index says which those are.
fn mentions_in(index: &Index, name: &str) -> Result<Vec<NoteMention>, String> {
    let wanted = hash(name);
    let part = |c: char| c.is_alphanumeric() || matches!(c, '_' | '$');
    let names = |line: &str| {
        line.match_indices(name).any(|(at, _)| {
            !line[..at].chars().next_back().is_some_and(part)
                && !line[at + name.len()..].chars().next().is_some_and(part)
        })
    };
    let mut found = Vec::new();
    for file in index.files.values() {
        if found.len() == MAX_MENTIONS || name.is_empty() {
            break;
        }
        if file.group != "markdown" || file.words.binary_search(&wanted).is_err() {
            continue;
        }
        let data = match &index.source {
            Source::Disk => std::fs::read(index.root.join(&file.path)).ok(),
            Source::Commit(ids) => match ids.get(&file.path) {
                Some(id) => blobs(&index.root, &[id.as_str()])?.pop(),
                None => None,
            },
        };
        let Some(data) = data else { continue };
        let text = String::from_utf8_lossy(&data);
        let Some(line) = text.lines().position(names) else { continue };
        let line = line as u32;
        let heading = file
            .definitions
            .iter()
            .rev()
            .find(|d| d.kind == "heading" && d.line <= line)
            .map(|d| d.name.clone())
            .unwrap_or_default();
        found.push(NoteMention {
            path: file.path.clone(),
            line,
            heading,
        });
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use crate::testing::{alone, expect_within_budget, least_within, median_of, timed, wait_until};
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str, files: &[(&str, &str)]) -> Folder {
            let dir = std::env::temp_dir().join(format!("comonad-index-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let folder = Folder(dir);
            for (path, text) in files {
                folder.write(path, text);
            }
            folder
        }

        fn write(&self, path: &str, text: &str) {
            let path = self.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }

        fn git(&self, args: &[&str]) {
            let done = Command::new("git")
                .arg("-C")
                .arg(&self.0)
                .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
                .args(args)
                .output()
                .unwrap();
            assert!(done.status.success(), "{args:?}: {}", String::from_utf8_lossy(&done.stderr));
        }

        fn index(&self, rev: &str) -> Index {
            Index::build(&self.0.to_string_lossy(), rev).unwrap()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn found(index: &mut Index, query: &str) -> Vec<String> {
        search(&index.names(), query, 20)
            .into_iter()
            .map(|h| format!("{} {}:{}", h.name, h.path, h.line))
            .collect()
    }

    /// Applies watcher events until `done`; false if it never is.
    fn settle(index: &mut Index, done: impl Fn(&mut Index) -> bool) -> bool {
        wait_until(|| {
            index.refresh();
            done(index)
        })
    }

    #[test]
    fn notes_that_name_a_definition_say_under_which_heading() {
        let folder = Folder::new(
            "mentions",
            &[
                ("src/rank.ts", "export function rankPaths() {}\n"),
                ("docs/decisions.md", "# Decisions\n\n## Quick Open ranking\n\n`rankPaths` is pure.\n"),
                ("docs/other.md", "# Other\n\nrankPathsTwice is not it.\n"),
            ],
        );
        let index = folder.index("");
        let found = mentions_in(&index, "rankPaths").unwrap();
        let found: Vec<(&str, u32, &str)> = found.iter().map(|m| (m.path.as_str(), m.line, m.heading.as_str())).collect();
        assert_eq!(found, [("docs/decisions.md", 4, "Quick Open ranking")]);
    }

    #[test]
    fn mentions_among_5_000_notes_answer_under_100_ms() {
        let folder = Folder::new("mentions-bench", &[]);
        for i in 0..5_000 {
            folder.write(&format!("notes/d{}/n{i}.md", i % 50), "# Note\n\nNames shared_name here.\n");
        }
        let index = folder.index("");
        let (took, count) = timed(|| mentions_in(&index, "shared_name").unwrap().len());
        assert_eq!(count, MAX_MENTIONS);
        expect_within_budget("mentions among 5,000 notes", took, Duration::from_millis(100));
    }

    #[test]
    fn indexes_what_gitignore_keeps_up_to_the_size_limit() {
        let big = format!("fn big_one() {{}}\n{}", "// x\n".repeat(300_000));
        let folder = Folder::new(
            "ignore",
            &[
                (".gitignore", "gen/\n*.skip.rs\n"),
                ("a.rs", "fn kept() {}\n"),
                ("gen/b.rs", "fn generated() {}\n"),
                ("c.skip.rs", "fn skipped() {}\n"),
                ("sub/.gitignore", "d.rs\n"),
                ("sub/d.rs", "fn nested() {}\n"),
                ("node_modules/e.js", "function vendored() {}\n"),
                ("big.rs", &big),
                ("notes.txt", "kept"),
                ("conf.json", "{\"port\": 1}"),
            ],
        );
        let mut index = folder.index("");
        assert_eq!(found(&mut index, ""), ["kept a.rs:0"]);
    }

    #[test]
    fn follows_changes_without_reading_the_folder_again() {
        let folder = Folder::new("watch", &[("a.rs", "fn first() {}\n"), ("d/b.rs", "fn inside() {}\n")]);
        let mut index = folder.index("");
        assert_eq!(found(&mut index, "").len(), 2);
        let untouched = Arc::as_ptr(&index.files["a.rs"]);

        folder.write("d/c.rs", "fn second() {}\n");
        assert!(settle(&mut index, |i| found(i, "second") == ["second d/c.rs:0"]));
        folder.write("d/c.rs", "// moved\nfn renamed() {}\n");
        assert!(settle(&mut index, |i| found(i, "renamed") == ["renamed d/c.rs:1"]));
        assert!(found(&mut index, "second").is_empty());
        std::fs::remove_dir_all(folder.0.join("d")).unwrap();
        assert!(settle(&mut index, |i| found(i, "") == ["first a.rs:0"]));
        assert_eq!(Arc::as_ptr(&index.files["a.rs"]), untouched);
        folder.write(".gitignore", "a.rs\n");
        assert!(settle(&mut index, |i| found(i, "").is_empty()));
    }

    #[test]
    fn ranks_the_same_file_then_imports_then_the_same_folder() {
        let folder = Folder::new(
            "rank",
            &[
                ("src/main.ts", "import { load } from \"../lib/store\";\nload();\n"),
                ("src/near.ts", "export function load() {}\n"),
                ("lib/store.ts", "export function load() {}\n"),
                ("other/far.ts", "export function load() {}\n"),
                ("other/unrelated.py", "def load():\n    pass\n"),
            ],
        );
        let index = folder.index("");
        let files: Vec<_> = index.files.values().cloned().collect();
        let doc = Document::parse(
            lang::for_path("a.ts").unwrap(),
            std::fs::read_to_string(folder.0.join("src/main.ts")).unwrap(),
        )
        .unwrap();
        let from = Asked {
            path: "src/main.ts",
            group: group(doc.lang),
            imports: import_words(&doc),
        };
        let paths: Vec<String> = definitions_of(&files, &from, "load").into_iter().map(|h| h.path).collect();
        assert_eq!(paths, ["lib/store.ts", "src/near.ts", "other/far.ts"]);
    }

    #[test]
    fn a_commit_is_indexed_from_git_objects() {
        let folder = Folder::new("commit", &[("a.rs", "fn committed() {}\n")]);
        folder.git(&["init", "-q"]);
        folder.git(&["add", "-A"]);
        folder.git(&["commit", "-qm", "a"]);
        folder.write("a.rs", "fn working() {}\n");
        folder.write("b.rs", "fn untracked() {}\n");
        let mut index = folder.index("HEAD");
        assert_eq!(found(&mut index, ""), ["committed a.rs:0"]);
    }

    #[test]
    fn a_commit_leaves_out_what_the_folder_walk_does() {
        let folder = Folder::new(
            "commit-ignore",
            &[
                (".gitignore", "gen/\n*.skip.rs\n"),
                ("a.rs", "fn kept() {}\n"),
                ("gen/b.rs", "fn generated() {}\n"),
                ("c.skip.rs", "fn skipped() {}\n"),
                (".hidden/h.rs", "fn hidden() {}\n"),
                ("node_modules/e.js", "function vendored() {}\n"),
                ("sub/.gitignore", "d.rs\n!e.skip.rs\n"),
                ("sub/d.rs", "fn nested() {}\n"),
                ("sub/e.skip.rs", "fn readmitted() {}\n"),
                ("sub/f.skip.rs", "fn skipped_below() {}\n"),
                ("sub/g.rs", "fn below() {}\n"),
                ("sub/node_modules/i.js", "function vendored_below() {}\n"),
                ("sub/local.rs", "fn excluded() {}\n"),
            ],
        );
        // A symbolic link's blob is its target, here text that would parse.
        #[cfg(unix)]
        std::os::unix::fs::symlink("fn linked() {}", folder.0.join("link.rs")).unwrap();
        folder.git(&["init", "-q"]);
        folder.write(".git/info/exclude", "local.rs\n");
        // Committed in spite of the rules.
        folder.git(&["add", "-A", "-f"]);
        folder.git(&["commit", "-qm", "a"]);
        let kept = ["below sub/g.rs:0", "kept a.rs:0", "readmitted sub/e.skip.rs:0"];
        let sorted = |mut index: Index| {
            let mut all = found(&mut index, "");
            all.sort();
            all
        };
        assert_eq!(sorted(folder.index("")), kept);
        assert_eq!(sorted(folder.index("HEAD")), kept);

        // A folder inside the repository takes the rules above it.
        let below = |rev: &str| sorted(Index::build(&folder.0.join("sub").to_string_lossy(), rev).unwrap());
        assert_eq!(below("HEAD"), ["below g.rs:0", "readmitted e.skip.rs:0"]);
        assert_eq!(below(""), below("HEAD"));

        // The commit's rules count, not those of the working tree.
        folder.write(".gitignore", "a.rs\n");
        assert_eq!(sorted(folder.index("HEAD")), kept);
    }

    #[test]
    fn the_module_answers_definitions_and_references_with_unsaved_text() {
        let folder = Folder::new(
            "module",
            &[("a.rs", "fn helper() {}\nfn main() { helper(); }\n"), ("b.rs", "fn other() { helper(); helpers(); }\n")],
        );
        let id = format!("test-{}", std::process::id());
        let slot = Arc::new(Mutex::new(Some(folder.index(""))));
        lock(indexes()).insert(id.clone(), slot);
        let hits = references(&id, "helper", "a.rs", "").unwrap().hits;
        let shown: Vec<String> = hits.iter().map(|h| format!("{}:{}:{}", h.path, h.line, h.column)).collect();
        assert_eq!(shown, ["a.rs:0:3", "a.rs:1:12", "b.rs:0:13"]);
        lock(indexes()).remove(&id);
    }

    /// Budgets of the task: 20,000 files build in the background under 5 s, a
    /// query answers under 50 ms.
    #[test]
    fn twenty_thousand_files_index_and_answer_in_budget() {
        let _alone = alone();
        let folder = Folder::new("scale", &[]);
        for d in 0..200 {
            let dir = folder.0.join(format!("m{d}"));
            std::fs::create_dir_all(&dir).unwrap();
            for f in 0..100 {
                let mut text = format!("use crate::m{}::Thing{f};\n\npub struct Widget{d}_{f} {{ size: u32 }}\n\n", (d + 1) % 200);
                for n in 0..12 {
                    text.push_str(&format!(
                        "pub fn compute_value_{d}_{f}_{n}(input: u32) -> u32 {{\n    let doubled = input * 2;\n    if doubled > {n} {{ doubled - 1 }} else {{ shared_helper(doubled) }}\n}}\n\n"
                    ));
                }
                std::fs::write(dir.join(format!("f{f}.rs")), text).unwrap();
            }
        }
        // Each build is a first one: it starts from the folder alone.
        let started = Instant::now();
        let budget = Duration::from_secs(5);
        let (built, mut index) = least_within(budget, || timed(|| folder.index("")));
        let status = index.status(started);
        assert_eq!(status.files, 20_000);
        assert!(status.symbols >= 280_000, "{}", status.symbols);
        expect_within_budget("symbol index of 20,000 files", built, budget);

        index.refresh();
        let names = index.names();
        for query in ["cv199_9", "widget", "c", "compute_value_100_50_3"] {
            let (took, hits) = median_of(5, || search(&names, query, 50));
            assert!(!hits.is_empty(), "{query}");
            expect_within_budget(&format!("symbol search for {query}"), took, Duration::from_millis(50));
        }
        println!("built {} files, {} symbols", status.files, status.symbols);
    }
}
