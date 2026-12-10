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

const VERSION: i64 = 1;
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

/// A store file: its folder and its annotations, kept as read.
pub struct Store {
    pub folder: String,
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

/// Reads a store file's text; says what is wrong when it is not a store file.
pub fn parse_store(text: &str) -> Result<Store, String> {
    let raw = json::parse(text).map_err(|e| format!("not JSON: {e}"))?;
    if !raw.is_object() {
        return Err("not a JSON object".into());
    }
    if raw.get("version").and_then(Json::as_i64) != Some(VERSION) {
        return Err(format!("unknown version {}", raw.get("version").map(Json::compact).unwrap_or("undefined".into())));
    }
    let folder = raw.get("folder").and_then(Json::as_string).ok_or("no folder")?;
    let list = raw.get("annotations").and_then(Json::as_array).ok_or("no list of annotations")?;
    for (i, a) in list.iter().enumerate() {
        Annotation::from_json(a).map_err(|e| format!("annotation {i}: {e}"))?;
    }
    Ok(Store { folder, raw })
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

    pub fn file(&self, folder: &str) -> PathBuf {
        self.dir.join(store_file_name(folder))
    }

    /// The store of the folder at absolute path `folder`; `None` when it has none.
    pub fn read(&self, folder: &str) -> Result<Option<Store>, StoreError> {
        let file = self.file(folder);
        let text = match fs::read_to_string(&file) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(StoreError(format!("cannot read the annotation store {}: {e}", file.display()))),
        };
        let store = parse_store(&text).map_err(|e| {
            StoreError(format!(
                "the annotation store {} cannot be read ({e}); open the folder in Comonad, which keeps it aside and starts a new one",
                file.display()
            ))
        })?;
        if store.folder != folder {
            return Err(StoreError(format!("the store file {} belongs to {}, not {folder}", file.display(), store.folder)));
        }
        Ok(Some(store))
    }

    /// Every store file that can be read, with its folder.
    pub fn all(&self) -> Vec<Store> {
        let Ok(entries) = fs::read_dir(&self.dir) else { return Vec::new() };
        let mut stores: Vec<Store> = entries
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
            .filter_map(|e| fs::read_to_string(e.path()).ok())
            .filter_map(|text| parse_store(&text).ok())
            .collect();
        stores.sort_by(|a, b| a.folder.cmp(&b.folder));
        stores
    }

    /// Changes the store of `folder` under its lock: `change` gets it as it is
    /// on disk now and says whether it changed it; only then is it written.
    pub fn update<T>(
        &self,
        folder: &str,
        change: impl FnOnce(&mut Store) -> Result<(T, bool), StoreError>,
    ) -> Result<T, StoreError> {
        let file = self.file(folder);
        let _lock = Lock::take(&file)?;
        let mut store = self.read(folder)?.ok_or_else(|| StoreError(format!("{folder} has no annotations")))?;
        let (result, changed) = change(&mut store)?;
        if changed {
            write_atomically(&file, &(store.raw.pretty() + "\n"))
                .map_err(|e| StoreError(format!("cannot write the annotation store {}: {e}", file.display())))?;
        }
        Ok(result)
    }
}

/// A unique name for a temporary file.
fn unique() -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("{}-{nanos}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed))
}

/// Writes `text` to a temporary file beside `file`, then renames it over `file`.
fn write_atomically(file: &Path, text: &str) -> io::Result<()> {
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
    fn refuses_what_is_not_a_store() {
        for bad in ["[]", "{}", r#"{"version":2,"folder":"/a","annotations":[]}"#, r#"{"version":1,"annotations":[]}"#,
            r#"{"version":1,"folder":"/a","annotations":[{"id":"x"}]}"#] {
            assert!(parse_store(bad).is_err(), "{bad}");
        }
        assert!(parse_store(r#"{"version":1,"folder":"/a","annotations":[]}"#).is_ok());
    }
}
