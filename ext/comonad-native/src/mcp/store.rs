//! The app's annotation store (`src/annotations/store.ts`), read and changed from
//! outside the app: one JSON file per folder in `annotations` in the app's data
//! directory. A change takes the store's lock (the directory `<file>.lock`,
//! which the app takes too), reads the file again, changes only what it must,
//! writes a temporary file and renames it over the store file. A store file
//! that cannot be read is reported and left alone: the app moves it aside.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime};

use sha2::{Digest, Sha256};

use super::anchor::Annotation;
use super::json::{self, Json};
use crate::scope::{self, Scope};

const VERSION: i64 = 2;
const LEGACY_VERSION: i64 = 1;
/// A lock older than this was left by a process that ended while holding it.
const STALE_LOCK: Duration = Duration::from_secs(10);
/// How long a change waits for the lock.
const LOCK_WAIT: Duration = Duration::from_secs(5);

/// The app's data directory, as nsh chooses it for the app id `app.comonad`
/// when `nsh.json` sets no `dataDir`.
pub fn default_data_dir() -> Option<PathBuf> {
    const ID: &str = "app.comonad";
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(target_os = "macos") {
        env("HOME").map(|h| h.join("Library/Application Support").join(ID))
    } else if cfg!(windows) {
        env("APPDATA").map(|d| d.join(ID))
    } else {
        env("XDG_DATA_HOME").or_else(|| env("HOME").map(|h| h.join(".local/share"))).map(|d| d.join(ID))
    }
}

/// The store file's name for the folder at absolute path `folder`, as `storeFileName` gives it.
pub fn store_file_name(folder: &str) -> String {
    let mut readable = String::new();
    let mut in_run = false;
    for c in folder.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
            readable.push(c);
            in_run = false;
        } else if !in_run {
            readable.push('-');
            in_run = true;
        }
    }
    let readable = readable.trim_matches('-');
    // Only ASCII is left, so bytes are UTF-16 units: `slice(-80)`.
    let readable = &readable[readable.len().saturating_sub(80)..];
    let hash: String = Sha256::digest(folder.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{hash}.json", if readable.is_empty() { "root" } else { readable })
}

/// A store file's name, hashed: a staging file carries its target this way.
fn target_hash(target: &Path) -> String {
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    Sha256::digest(name.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// A staging file's name: the old file, the target it is being moved to, and a unique part.
fn staging_name(legacy: &Path, target: &Path) -> PathBuf {
    legacy.with_file_name(format!(
        "{}.migrating-{}-{}",
        legacy.file_name().unwrap_or_default().to_string_lossy(),
        target_hash(target),
        unique()
    ))
}

/// A backup's name, for an old file whose migration finished.
fn migrated_name(legacy: &Path) -> PathBuf {
    legacy.with_file_name(format!(
        "{}.migrated-{}",
        legacy.file_name().unwrap_or_default().to_string_lossy(),
        unique()
    ))
}

/// A store file: the scope it belongs to and its annotations, kept as read.
pub struct Store {
    pub scope: Scope,
    pub worktrees: Vec<String>,
    /// The file's whole content, to write back with only some fields changed.
    raw: Json,
}

impl Store {
    pub fn annotations(&self) -> Vec<Annotation> {
        self.raw
            .get("annotations")
            .and_then(Json::as_array)
            .map(|list| list.iter().filter_map(|a| Annotation::from_json(a).ok()).collect())
            .unwrap_or_default()
    }

    /// The stored annotation of id `id`, as JSON, to change.
    pub fn annotation_mut(&mut self, id: &str) -> Option<&mut Json> {
        self.raw.annotations_mut()?.iter_mut().find(|a| a.get("id").and_then(Json::as_string).as_deref() == Some(id))
    }
}

impl Json {
    pub(crate) fn annotations_mut(&mut self) -> Option<&mut Vec<Json>> {
        match self {
            Json::Obj(pairs) => pairs.iter_mut().find(|(k, _)| k == "annotations").and_then(|(_, v)| v.as_array_mut()),
            _ => None,
        }
    }
}

/// The version a store file's text names, when it names one.
pub fn store_version(text: &str) -> Option<i64> {
    json::parse(text).ok()?.get("version").and_then(Json::as_i64)
}

/// Reads a store file's text; says what is wrong when it is not one.
pub fn parse_store(text: &str) -> Result<Store, String> {
    let raw = json::parse(text).map_err(|e| format!("not JSON: {e}"))?;
    if !raw.is_object() {
        return Err("not a JSON object".into());
    }
    if raw.get("version").and_then(Json::as_i64) != Some(VERSION) {
        return Err(format!("unknown version {}", raw.get("version").map(Json::compact).unwrap_or("undefined".into())));
    }
    let string = |key: &str| raw.get(key).and_then(Json::as_string).ok_or(format!("no {key}"));
    let kind = string("kind")?;
    if kind != "repo" && kind != "folder" {
        return Err(format!("unknown kind {kind:?}"));
    }
    let branch = match raw.get("branch") {
        None | Some(Json::Null) => None,
        Some(v) => Some(v.as_string().ok_or("a branch that is not text")?),
    };
    let worktrees = raw
        .get("worktrees")
        .and_then(Json::as_array)
        .ok_or("no worktrees")?
        .iter()
        .map(|w| w.as_string().ok_or("a worktree that is not text"))
        .collect::<Result<Vec<String>, _>>()?;
    let list = raw.get("annotations").and_then(Json::as_array).ok_or("no list of annotations")?;
    for (i, a) in list.iter().enumerate() {
        Annotation::from_json(a).map_err(|e| format!("annotation {i}: {e}"))?;
    }
    let scope = Scope {
        state: "ok".into(),
        message: String::new(),
        kind,
        repo: string("repo")?,
        folder: string("folder")?,
        root: string("root")?,
        detached: branch.is_none(),
        branch,
        commit: string("commit")?,
        short: string("short")?,
    };
    Ok(Store { scope, worktrees, raw })
}

/// The folder an old (version 1) store file names, when it is one.
pub fn parse_legacy_folder(text: &str) -> Result<String, String> {
    let raw = json::parse(text).map_err(|e| format!("not JSON: {e}"))?;
    if raw.get("version").and_then(Json::as_i64) != Some(LEGACY_VERSION) {
        return Err("not a version 1 store file".into());
    }
    raw.get("folder").and_then(Json::as_string).ok_or_else(|| "no folder".into())
}

/// Whether `store` is the set `scope` names. A branch's set is taken over as
/// its commit moves; a detached HEAD's is not.
pub fn same_scope(store: &Scope, scope: &Scope) -> bool {
    if store.kind != scope.kind {
        return false;
    }
    if scope.kind != "repo" {
        return store.folder == scope.folder;
    }
    store.repo == scope.repo
        && (match (&scope.branch, &store.branch) {
            (Some(b), Some(s)) => b == s,
            (None, None) => scope.commit == store.commit,
            _ => false,
        })
}

/// The annotation store in a data directory.
pub struct StoreDir {
    pub dir: PathBuf,
}

#[derive(Debug)]
pub struct StoreError(pub String);

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl StoreDir {
    pub fn in_data_dir(data_dir: &Path) -> StoreDir {
        StoreDir { dir: data_dir.join("annotations") }
    }

    /// The store file of `scope`.
    pub fn file(&self, scope: &Scope) -> PathBuf {
        self.dir.join(store_file_name(&scope::key(scope)))
    }

    /// The store of `scope`; `None` when it has none. An old store file of the
    /// folder (one per folder, before scopes) is moved to this branch's set
    /// on first read, with the old file kept beside it as a backup.
    pub fn read(&self, scope: &Scope) -> Result<Option<Store>, StoreError> {
        let file = self.file(scope);
        let legacy = self.dir.join(store_file_name(&scope.folder));
        // A staging file whose target is there belongs to a finished migration:
        // finish it, so a removed set can never come back from it. It may come
        // from another worktree's legacy file, so match it by target.
        self.finish_staging(&file)?;
        self.settle_staging(&legacy, &file)?;
        if !file.exists() {
            self.migrate_legacy(scope)?;
        }
        let text = match fs::read_to_string(&file) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(StoreError(format!("cannot read the annotation store {}: {e}", file.display()))),
        };
        if store_version(&text) == Some(LEGACY_VERSION) {
            if scope.is_repo() {
                return Err(StoreError(format!(
                    "the annotation store {} is still one per folder; open the folder in Comonad to move it to its branch",
                    file.display()
                )));
            }
            let folder = parse_legacy_folder(&text)
                .map_err(|e| StoreError(format!("the annotation store {} cannot be read ({e})", file.display())))?;
            if folder != scope.folder {
                return Err(StoreError(format!(
                    "the store file {} belongs to another folder or branch ({}), not {}",
                    file.display(),
                    folder,
                    scope::label(scope)
                )));
            }
            let raw = json::parse(&text)
                .map_err(|e| StoreError(format!("the annotation store {} cannot be read ({e})", file.display())))?;
            return Ok(Some(Store { scope: scope.clone(), worktrees: vec![scope.root.clone()], raw }));
        }
        let store = parse_store(&text).map_err(|e| {
            StoreError(format!(
                "the annotation store {} cannot be read ({e}); open the folder in Comonad, which keeps it aside and starts a new one",
                file.display()
            ))
        })?;
        if !same_scope(&store.scope, scope) {
            return Err(StoreError(format!(
                "the store file {} belongs to another folder or branch ({}), not {}",
                file.display(),
                scope::label(&store.scope),
                scope::label(scope)
            )));
        }
        Ok(Some(store))
    }

    /// Moves a version 1 store file of `scope`'s folder to `scope`'s set. The
    /// old file is renamed out of the way first, so only one branch can claim
    /// it, and kept as `<file>.migrated-<stamp>`; no annotation is lost.
    fn migrate_legacy(&self, scope: &Scope) -> Result<(), StoreError> {
        let legacy = self.dir.join(store_file_name(&scope.folder));
        let file = self.file(scope);
        if legacy == file {
            // A folder's set is its old file under its own name: a staging
            // file left by a crash was put back by `read`.
            return Ok(());
        }
        if !scope.is_repo() {
            return Ok(());
        }
        self.settle_staging(&legacy, &file)?;
        if !legacy.exists() {
            return Ok(());
        }
        let staging = staging_name(&legacy, &file);
        match fs::rename(&legacy, &staging) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(StoreError(format!("cannot move the old annotation store {}: {e}", legacy.display()))),
        }
        let text = match fs::read_to_string(&staging) {
            Ok(t) => t,
            Err(e) => {
                let _ = fs::rename(&staging, &legacy);
                return Err(StoreError(format!("cannot read the old annotation store {}: {e}", staging.display())));
            }
        };
        let folder = match parse_legacy_folder(&text) {
            Ok(folder) if folder == scope.folder => folder,
            Ok(_) => {
                let _ = fs::rename(&staging, &legacy);
                return Ok(());
            }
            Err(e) => {
                let _ = fs::rename(&staging, &legacy);
                return Err(StoreError(format!("the old annotation store {} cannot be read ({e})", legacy.display())));
            }
        };
        let mut raw = json::parse(&text).map_err(|e| StoreError(format!("the old annotation store {} cannot be read ({e})", legacy.display())))?;
        raw.set("version", Json::int(VERSION));
        raw.set("kind", Json::str("repo"));
        raw.set("repo", Json::str(&scope.repo));
        raw.set("folder", Json::str(&folder));
        raw.set("root", Json::str(&scope.root));
        raw.set("branch", scope.branch.as_ref().map_or(Json::Null, |b| Json::str(b)));
        raw.set("commit", Json::str(&scope.commit));
        raw.set("short", Json::str(&scope.short));
        raw.set("worktrees", Json::Arr(vec![Json::str(&scope.root)]));
        if let Err(e) = write_atomically(&file, &(raw.pretty() + "\n")) {
            let _ = fs::rename(&staging, &legacy);
            return Err(StoreError(format!("cannot write the annotation store {}: {e}", file.display())));
        }
        let backup = migrated_name(&legacy);
        let _ = fs::rename(&staging, &backup);
        Ok(())
    }

    /// Removes `scope`'s stored set, finishing a migration whose target is
    /// there first, so a staging file cannot bring it back.
    pub fn remove(&self, scope: &Scope) -> Result<(), StoreError> {
        let file = self.file(scope);
        let legacy = self.dir.join(store_file_name(&scope.folder));
        self.finish_staging(&file)?;
        self.settle_staging(&legacy, &file)?;
        match fs::remove_file(&file) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(StoreError(format!("cannot remove the annotation store {}: {e}", file.display()))),
        }
    }

    /// Settles the staging files of `legacy` for `target`. One whose target is
    /// there finished writing it: it becomes a `.migrated` backup, never put
    /// back. One whose target is missing is from a crash before the write: it
    /// goes back to `legacy`, to be migrated once. Old staging names, with no
    /// target, are put back as they were.
    fn settle_staging(&self, legacy: &Path, target: &Path) -> Result<(), StoreError> {
        let Ok(entries) = fs::read_dir(&self.dir) else { return Ok(()) };
        let prefix = format!(
            "{}.migrating-",
            legacy.file_name().unwrap_or_default().to_string_lossy()
        );
        let mut names: Vec<String> = entries
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with(&prefix))
            .collect();
        names.sort();
        let hash = target_hash(target);
        let target_there = target.exists();
        let mut legacy_there = legacy.exists();
        for name in names {
            let rest = &name[prefix.len()..];
            let bytes = rest.as_bytes();
            let embedded = if bytes.len() >= 65
                && bytes[64] == b'-'
                && bytes[..64]
                    .iter()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
            {
                std::str::from_utf8(&bytes[..64]).ok()
            } else {
                None
            };
            let Some(embedded) = embedded else {
                // From a build that named staging files without their target.
                if !legacy_there {
                    self.move_staging(&name, legacy)?;
                    legacy_there = true;
                }
                continue;
            };
            if embedded != hash {
                continue;
            }
            if target_there {
                let backup = migrated_name(legacy);
                self.move_staging(&name, &backup)?;
            } else if !legacy_there {
                self.move_staging(&name, legacy)?;
                legacy_there = true;
            }
        }
        Ok(())
    }

    /// Finishes staging files of `target`, whose name a staging file carries
    /// by its hash, whether or not `legacy` is known.
    fn finish_staging(&self, target: &Path) -> Result<(), StoreError> {
        if !target.exists() {
            return Ok(());
        }
        let Ok(entries) = fs::read_dir(&self.dir) else { return Ok(()) };
        let hash = target_hash(target);
        for entry in entries.filter_map(Result::ok) {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(at) = name.rfind(".migrating-") else { continue };
            let rest = &name[at + ".migrating-".len()..];
            let bytes = rest.as_bytes();
            let embedded = if bytes.len() >= 65
                && bytes[64] == b'-'
                && bytes[..64]
                    .iter()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
            {
                std::str::from_utf8(&bytes[..64]).ok()
            } else {
                None
            };
            if embedded != Some(hash.as_str()) {
                continue;
            }
            let legacy = self.dir.join(&name[..at]);
            let backup = migrated_name(&legacy);
            self.move_staging(&name, &backup)?;
        }
        Ok(())
    }

    fn move_staging(&self, name: &str, to: &Path) -> Result<(), StoreError> {
        match fs::rename(self.dir.join(name), to) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(StoreError(format!("cannot move a staging annotation store: {e}"))),
        }
    }

    /// Every store file that can be read, with its scope. An old file of a
    /// folder is moved to the branch checked out there on first read.
    pub fn all(&self) -> Vec<Store> {
        let Ok(entries) = fs::read_dir(&self.dir) else { return Vec::new() };
        let mut stores: Vec<Store> = Vec::new();
        let mut staging: Vec<PathBuf> = Vec::new();
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.contains(".migrating-") {
                staging.push(path);
                continue;
            }
            if !name.ends_with(".json") {
                continue;
            }
            let _ = self.finish_staging(&path);
            let Ok(text) = fs::read_to_string(&path) else { continue };
            match store_version(&text) {
                Some(VERSION) => {
                    if let Ok(store) = parse_store(&text) {
                        stores.push(store);
                    }
                }
                Some(LEGACY_VERSION) => {
                    if let Ok(folder) = parse_legacy_folder(&text) {
                        if let Ok(scope) = scope::resolve(&folder) {
                            if let Ok(Some(store)) = self.read(&scope) {
                                stores.push(store);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        // An old store a crash left under its staging name is put back and
        // moved to the branch checked out there, so it is listed, not lost.
        for path in staging {
            let Ok(text) = fs::read_to_string(&path) else { continue };
            let Ok(folder) = parse_legacy_folder(&text) else { continue };
            let Ok(scope) = scope::resolve(&folder) else { continue };
            if let Ok(Some(store)) = self.read(&scope) {
                stores.push(store);
            }
        }
        stores.sort_by(|a, b| scope::key(&a.scope).cmp(&scope::key(&b.scope)));
        stores.dedup_by(|a, b| scope::key(&a.scope) == scope::key(&b.scope));
        stores
    }

    /// Changes the store of `scope` under its lock: `change` gets it as it is
    /// on disk now and says whether it changed it; only then is it written.
    pub fn update<T>(
        &self,
        scope: &Scope,
        change: impl FnOnce(&mut Store) -> Result<(T, bool), StoreError>,
    ) -> Result<T, StoreError> {
        let file = self.file(scope);
        let _lock = Lock::take(&file)?;
        let mut store = self.read(scope)?.ok_or_else(|| StoreError(format!("{} has no annotations", scope.folder)))?;
        let (result, changed) = change(&mut store)?;
        if changed {
            let mut worktrees = store.worktrees.clone();
            if !worktrees.iter().any(|w| w == &scope.root) {
                worktrees.push(scope.root.clone());
            }
            store.raw.set("version", Json::int(VERSION));
            store.raw.set("kind", Json::str(&scope.kind));
            store.raw.set("repo", Json::str(&scope.repo));
            store.raw.set("folder", Json::str(&scope.folder));
            store.raw.set("root", Json::str(&scope.root));
            store.raw.set("commit", Json::str(&scope.commit));
            store.raw.set("short", Json::str(&scope.short));
            store.raw.set("branch", scope.branch.as_ref().map_or(Json::Null, |b| Json::str(b)));
            store.raw.set("worktrees", Json::Arr(worktrees.iter().map(|w| Json::str(w)).collect()));
            write_atomically(&file, &(store.raw.pretty() + "\n"))
                .map_err(|e| StoreError(format!("cannot write the annotation store {}: {e}", file.display())))?;
        }
        Ok(result)
    }
}

/// Writes a new store file atomically: a temporary file beside it, renamed over it.
pub fn write_atomically(file: &Path, text: &str) -> io::Result<()> {
    let mut name = file.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".{}.tmp", unique()));
    let temporary = file.with_file_name(name);
    let result = (|| {
        fs::write(&temporary, text)?;
        replace(&temporary, file)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// A unique name for a temporary file.
fn unique() -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{}-{nanos}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed))
}


/// Moves `from` over `to`, replacing `to` when it exists.
///
/// An existing `to` is handled by `std::fs::rename` itself, on every platform.
/// Its documentation (<https://doc.rust-lang.org/std/fs/fn.rename.html>) says:
/// "If `to` already exists, it will be replaced." On Windows it moves with
/// `MoveFileExW` and `MOVEFILE_REPLACE_EXISTING`, or with
/// `SetFileInformationByHandle` and `FILE_RENAME_FLAG_REPLACE_IF_EXISTS`.
///
/// What can still fail on Windows is a sharing violation: another process
/// (the app, reading the store) has `to` open without delete sharing, and the
/// move fails with `PermissionDenied`. That passes within moments, so only
/// that error is retried, for up to a second; any other error is returned.
fn replace(from: &Path, to: &Path) -> io::Result<()> {
    let deadline = Instant::now() + Duration::from_secs(1);
    loop {
        match fs::rename(from, to) {
            Err(e) if cfg!(windows) && e.kind() == io::ErrorKind::PermissionDenied && Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(20));
            }
            result => return result,
        }
    }
}

/// The store's lock, held while it lives: the directory `<store file>.lock`.
struct Lock(PathBuf);

impl Lock {
    fn take(file: &Path) -> Result<Lock, StoreError> {
        let mut name = file.file_name().unwrap_or_default().to_os_string();
        name.push(".lock");
        let path = file.with_file_name(name);
        let deadline = Instant::now() + LOCK_WAIT;
        loop {
            match fs::create_dir(&path) {
                Ok(()) => return Ok(Lock(path)),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                    let age = fs::metadata(&path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
                    if age.is_some_and(|a| a > STALE_LOCK) {
                        let _ = fs::remove_dir(&path);
                        continue;
                    }
                    if Instant::now() > deadline {
                        return Err(StoreError(format!("the annotation store is busy (locked by {})", path.display())));
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    // No store directory: there is no store to change either.
                    return Err(StoreError(format!("no annotation store in {}", path.parent().unwrap_or(&path).display())));
                }
                Err(e) => return Err(StoreError(format!("cannot lock the annotation store: {e}"))),
            }
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    fn scope(folder: &str) -> Scope {
        Scope {
            state: "ok".into(),
            message: String::new(),
            kind: "repo".into(),
            repo: format!("{folder}/.git"),
            folder: folder.to_string(),
            root: folder.to_string(),
            branch: Some("main".into()),
            detached: false,
            commit: "0123456789abcdef".into(),
            short: "01234567".into(),
        }
    }

    fn v2_store(scope: &Scope) -> String {
        format!(
            r#"{{"version":2,"kind":"repo","repo":{},"folder":{},"root":{},"branch":"main","commit":"0123456789abcdef","short":"01234567","worktrees":[],"annotations":[]}}"#,
            Json::str(&scope.repo).compact(),
            Json::str(&scope.folder).compact(),
            Json::str(&scope.root).compact()
        )
    }

    #[test]
    fn names_store_files_as_the_app_does() {
        // The app's name for this folder: src/annotations/store.test.ts checks the same.
        assert_eq!(
            store_file_name("/Users/me/project"),
            "Users-me-project-8779b387e6b0f90a33ebde9693f1e59fd750ec3c2df5d78aed6505e3971f119e.json"
        );
        assert!(store_file_name("/").starts_with("root-"));
        let long = format!("/{}", "a".repeat(100));
        assert_eq!(store_file_name(&long).split('-').next().unwrap().len(), 80);
        assert!(store_file_name("/a b/ü/c").starts_with("a-b-c-"));
    }

    #[test]
    fn a_write_replaces_an_existing_store_file() {
        let dir = std::env::temp_dir().join(format!("comonad-mcp-replace-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("store.json");
        fs::write(&file, "old").unwrap();
        write_atomically(&file, "new").unwrap();
        write_atomically(&file, "newer").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "newer");
        // No temporary file is left beside it.
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn replace_succeeds_over_an_existing_destination() {
        let dir = std::env::temp_dir().join(format!("comonad-mcp-rename-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let (from, to) = (dir.join("new.tmp"), dir.join("store.json"));
        fs::write(&to, "old").unwrap();
        fs::write(&from, "new").unwrap();
        replace(&from, &to).unwrap();
        assert_eq!(fs::read_to_string(&to).unwrap(), "new");
        assert!(!from.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn all_finds_an_old_store_left_under_its_staging_name() {
        let root = std::env::temp_dir().join(format!("comonad-scope-all-staging-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder = root.join("plain").to_string_lossy().into_owned();
        fs::create_dir_all(&folder).unwrap();
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let legacy = dir.dir.join(store_file_name(&folder));
        let staging = legacy.with_file_name(format!(
            "{}.migrating-crash",
            legacy.file_name().unwrap().to_string_lossy()
        ));
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&folder).compact()),
        )
        .unwrap();

        let stores = dir.all();
        assert_eq!(stores.len(), 1);
        assert_eq!(stores[0].scope.folder, folder);
        assert!(!staging.exists());
        assert!(legacy.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_staging_file_whose_target_was_written_becomes_a_backup() {
        let root = std::env::temp_dir().join(format!("comonad-scope-settled-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder = root.join("repo").to_string_lossy().into_owned();
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let scope = Scope {
            state: "ok".into(),
            message: String::new(),
            kind: "repo".into(),
            repo: format!("{folder}/.git"),
            folder: folder.clone(),
            root: folder.clone(),
            branch: Some("main".into()),
            detached: false,
            commit: "0123456789abcdef".into(),
            short: "01234567".into(),
        };
        let target = dir.file(&scope);
        let stored = format!(
            r#"{{"version":2,"kind":"repo","repo":{},"folder":{},"root":{},"branch":"main","commit":"0123456789abcdef","short":"01234567","worktrees":[],"annotations":[]}}"#,
            Json::str(&scope.repo).compact(),
            Json::str(&folder).compact(),
            Json::str(&folder).compact()
        );
        write_atomically(&target, &stored).unwrap();
        let legacy = dir.dir.join(store_file_name(&folder));
        let staging = staging_name(&legacy, &target);
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&folder).compact()),
        )
        .unwrap();

        assert!(dir.read(&scope).unwrap().is_some());
        assert_eq!(fs::read_to_string(&target).unwrap(), stored);
        assert!(!staging.exists());
        let backups: Vec<_> = fs::read_dir(&dir.dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains(".migrated-"))
            .collect();
        assert_eq!(backups.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_removed_set_does_not_come_back_from_a_staging_file() {
        let root = std::env::temp_dir().join(format!("comonad-scope-remove-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder = root.join("repo").to_string_lossy().into_owned();
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let scope = Scope {
            state: "ok".into(),
            message: String::new(),
            kind: "repo".into(),
            repo: format!("{folder}/.git"),
            folder: folder.clone(),
            root: folder.clone(),
            branch: Some("main".into()),
            detached: false,
            commit: "0123456789abcdef".into(),
            short: "01234567".into(),
        };
        let target = dir.file(&scope);
        write_atomically(
            &target,
            &format!(
                r#"{{"version":2,"kind":"repo","repo":{},"folder":{},"root":{},"branch":"main","commit":"0123456789abcdef","short":"01234567","worktrees":[],"annotations":[]}}"#,
                Json::str(&scope.repo).compact(),
                Json::str(&folder).compact(),
                Json::str(&folder).compact()
            ),
        )
        .unwrap();
        let legacy = dir.dir.join(store_file_name(&folder));
        let staging = staging_name(&legacy, &target);
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&folder).compact()),
        )
        .unwrap();

        dir.remove(&scope).unwrap();
        assert!(!target.exists());
        assert!(!staging.exists());
        assert!(!legacy.exists());
        assert!(dir.read(&scope).unwrap().is_none());
        assert!(!target.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_staging_file_whose_target_was_not_written_is_migrated_once() {
        let root = std::env::temp_dir().join(format!("comonad-scope-before-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder = root.join("repo").to_string_lossy().into_owned();
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let scope = Scope {
            state: "ok".into(),
            message: String::new(),
            kind: "repo".into(),
            repo: format!("{folder}/.git"),
            folder: folder.clone(),
            root: folder.clone(),
            branch: Some("main".into()),
            detached: false,
            commit: "0123456789abcdef".into(),
            short: "01234567".into(),
        };
        let target = dir.file(&scope);
        let legacy = dir.dir.join(store_file_name(&folder));
        let staging = staging_name(&legacy, &target);
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"# , Json::str(&folder).compact()),
        )
        .unwrap();

        assert!(dir.read(&scope).unwrap().is_some());
        assert!(!staging.exists());
        assert!(target.exists());
        assert!(!legacy.exists());
        // A second read migrates nothing more.
        assert!(dir.read(&scope).unwrap().is_some());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_staging_file_from_another_worktree_is_finished_with_the_shared_target() {
        let root = std::env::temp_dir().join(format!("comonad-scope-other-wt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let b = scope(&root.join("b").to_string_lossy());
        let a = scope(&root.join("a").to_string_lossy());
        let target = dir.file(&b);
        let stored = v2_store(&b);
        write_atomically(&target, &stored).unwrap();
        let legacy_a = dir.dir.join(store_file_name(&a.folder));
        let staging = staging_name(&legacy_a, &target);
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&a.folder).compact()),
        )
        .unwrap();

        assert!(dir.read(&b).unwrap().is_some());
        assert_eq!(fs::read_to_string(&target).unwrap(), stored);
        assert!(!staging.exists());
        let backups: Vec<_> = fs::read_dir(&dir.dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                name.starts_with(&store_file_name(&a.folder)) && name.contains(".migrated-")
            })
            .collect();
        assert_eq!(backups.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_removed_shared_set_cannot_be_revived_from_another_worktree_staging_file() {
        let root = std::env::temp_dir().join(format!("comonad-scope-other-wt-remove-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let b = scope(&root.join("b").to_string_lossy());
        let a = scope(&root.join("a").to_string_lossy());
        let target = dir.file(&b);
        write_atomically(&target, &v2_store(&b)).unwrap();
        let legacy_a = dir.dir.join(store_file_name(&a.folder));
        let staging = staging_name(&legacy_a, &target);
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&a.folder).compact()),
        )
        .unwrap();

        dir.remove(&b).unwrap();
        assert!(!target.exists());
        assert!(!staging.exists());
        assert!(!legacy_a.exists());
        // Reading the shared set from the other worktree revives nothing.
        assert!(dir.read(&a).unwrap().is_none());
        assert!(!target.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_what_is_not_a_store() {
        for bad in [
            "[]",
            "{}",
            r#"{"version":3,"folder":"/a","annotations":[]}"#,
            r#"{"version":2,"annotations":[]}"#,
            r#"{"version":2,"kind":"repo","repo":"/r","folder":"/a","root":"/a","branch":null,"commit":"c","short":"c","worktrees":[],"annotations":[{"id":"x"}]}"#,
        ] {
            assert!(parse_store(bad).is_err(), "{bad}");
        }
        let ok = r#"{"version":2,"kind":"folder","repo":"","folder":"/a","root":"/a","branch":null,"commit":"","short":"","worktrees":["/a"],"annotations":[]}"#;
        assert!(parse_store(ok).is_ok());
        assert_eq!(parse_legacy_folder(r#"{"version":1,"folder":"/a","annotations":[]}"#).unwrap(), "/a");
    }

    #[test]
    fn an_old_store_left_under_its_staging_name_is_recovered() {
        let root = std::env::temp_dir().join(format!("comonad-scope-staging-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let folder = "/tmp/project".to_string();
        let scope = Scope {
            state: "ok".into(),
            message: String::new(),
            kind: "repo".into(),
            repo: "/tmp/project/.git".into(),
            folder: folder.clone(),
            root: folder.clone(),
            branch: Some("main".into()),
            detached: false,
            commit: "0123456789abcdef".into(),
            short: "01234567".into(),
        };
        let legacy = dir.dir.join(store_file_name(&folder));
        let staging = legacy.with_file_name(format!(
            "{}.migrating-crash",
            legacy.file_name().unwrap().to_string_lossy()
        ));
        fs::write(
            &staging,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&folder).compact()),
        )
        .unwrap();

        let store = dir.read(&scope).unwrap().unwrap();
        assert!(store.annotations().is_empty());
        assert!(!staging.exists());
        assert!(!legacy.exists());
        assert!(dir.file(&scope).exists());
        let backups: Vec<_> = fs::read_dir(&dir.dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains(".migrated-"))
            .collect();
        assert_eq!(backups.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn an_old_folder_store_is_moved_to_the_branch_and_kept_as_a_backup() {
        let root = std::env::temp_dir().join(format!("comonad-scope-migrate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let repo = root.join("repo");
        fs::create_dir_all(&repo).unwrap();
        let git = |args: &[&str]| {
            assert!(Command::new("git").arg("-C").arg(&repo).args(args).stdout(Stdio::null()).stderr(Stdio::null()).status().unwrap().success());
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "t@example.com"]);
        git(&["config", "user.name", "T"]);
        fs::write(repo.join("a.txt"), "a\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "one"]);
        let folder = repo.to_string_lossy().into_owned();
        let scope = crate::scope::resolve(&folder).unwrap();
        let data = root.join("data");
        let dir = StoreDir::in_data_dir(&data);
        fs::create_dir_all(&dir.dir).unwrap();
        let legacy = dir.dir.join(store_file_name(&folder));
        fs::write(
            &legacy,
            format!(r#"{{"version":1,"folder":{},"annotations":[]}}"#, Json::str(&folder).compact()),
        )
        .unwrap();
        let store = dir.read(&scope).unwrap().unwrap();
        assert!(store.annotations().is_empty());
        assert!(dir.file(&scope).exists());
        assert!(!legacy.exists());
        let backups: Vec<_> = fs::read_dir(&dir.dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains(".migrated-"))
            .collect();
        assert_eq!(backups.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }
}
