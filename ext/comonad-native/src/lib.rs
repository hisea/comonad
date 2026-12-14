//! Comonad's Rust, an nshm of its own (`nsh.json` `"dependencies"`): what
//! the app imports from `comonad-native`. It holds only what nsh 0.9.0 does
//! not give TSX: the system's folder dialog, the app's command line, listing
//! a very large directory, and saving a file in place or creating it again.
//! The TypeScript declarations are generated into
//! `.nsh/types/comonad-native.d.ts`.
//!
//! The crate also builds `comonad-mcp`, the MCP server coding agents start
//! (`mcp`, `src/bin/comonad-mcp.rs`): TSX cannot read standard input in nsh
//! 0.9.0, and the app's host is a GUI, so the server is a small program of its
//! own. The app reaches it only through `Mcp`, for its tests.

pub mod anchors;
pub mod branch_notes;
pub mod changed_lines;
pub mod diff;
pub mod file_ops;
pub mod fonts;
pub mod git;
pub mod git_parse;
pub mod highlight;
pub mod images;
pub mod mcp;
pub mod picker;
pub mod quick_open;
pub mod replace;
pub mod scope;
pub mod search;
pub mod structure;
#[cfg(test)]
mod testing;
pub mod themes;
pub mod tree_watch;
pub mod vault;
pub mod vim;

/// `git`, started without a console window of its own on Windows: a console
/// program a windowed app starts there otherwise opens one each time, and the
/// app runs git for nearly everything it shows.
pub(crate) fn git_command() -> std::process::Command {
    #[allow(unused_mut)]
    let mut command = std::process::Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

use nsh_core::file_dialog::OpenDialog;
use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `comonad-native`.
#[native_module("comonad-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<Folders>()
        .module::<Launch>()
        .module::<Dirs>()
        .module::<file_ops::FileOps>()
        .module::<Files>()
        .module::<Mcp>()
        .module::<images::Images>()
        .module::<fonts::Fonts>()
        .module::<highlight::Highlight>()
        .module::<themes::Themes>()
        .module::<search::Search>()
        .module::<replace::Replace>()
        .module::<quick_open::QuickOpen>()
        .module::<changed_lines::ChangedLines>()
        .module::<diff::Diffs>()
        .module::<anchors::Anchors>()
        .module::<git_parse::GitParse>()
        .module::<git::GitRepo>()
        .module::<picker::Picker>()
        .module::<tree_watch::Tree>()
        .module::<vault::Vault>()
        .module::<vim::Vim>()
        .module::<structure::session::Structure>()
        .module::<structure::index::SymbolIndex>();
}

/// The MCP server's answers, for the app's tests: `nsh test` runs TSX tests
/// but not this crate's `cargo test`, and its engine cannot start processes.
#[module]
pub struct Mcp;

#[module]
impl Mcp {
    /// The answer `comonad-mcp --data-dir <data_dir>` gives to `message`, one
    /// JSON-RPC message; empty for a notification.
    pub fn handle(data_dir: String, message: String) -> Later<String> {
        Later::new(async move {
            blocking(move || {
                let server = mcp::server::Server::new(std::path::Path::new(&data_dir));
                mcp::server::handle(&server, &message)
                    .map(|answer| answer.compact())
                    .unwrap_or_default()
            })
            .await
            .map_err(|e| e.to_string())
        })
    }
}

/// Listing a directory too large for nsh's `fs.readdir`, which rejects one
/// of more than 10,000 entries (or 1 MiB of names) with `ERR_OUT_OF_RANGE`
/// and gives none of them (nsh 0.9.0).
#[module]
pub struct Dirs;

#[module]
impl Dirs {
    /// The first `limit` entries of directory `path`, in the order the
    /// system lists them: names, a directory's (a symlink to one too)
    /// ending with `/`. Rejects when the directory cannot be read.
    pub fn list_first(path: String, limit: u32) -> Later<Vec<String>> {
        Later::new(async move {
            blocking(move || list_first(&path, limit as usize))
                .await
                .map_err(|e| e.to_string())?
        })
    }
}

fn list_first(path: &str, limit: usize) -> Result<Vec<String>, String> {
    let entries = std::fs::read_dir(path).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    for entry in entries {
        if names.len() >= limit {
            break;
        }
        let Ok(entry) = entry else { continue };
        let mut name = entry.file_name().to_string_lossy().into_owned();
        if std::fs::metadata(entry.path()).is_ok_and(|m| m.is_dir()) {
            name.push('/');
        }
        names.push(name);
    }
    Ok(names)
}

/// The system's folder dialog.
#[module]
pub struct Folders;

#[module]
impl Folders {
    /// Shows the system's dialog for choosing one folder and resolves with
    /// its absolute path, or `null` when the user cancels.
    pub fn pick() -> Later<Option<String>> {
        Later::new(async move {
            let dialog = OpenDialog::folders().button_label("Open");
            let picked = pick_paths(dialog).await?;
            Ok::<_, String>(
                picked
                    .and_then(|paths| paths.into_iter().next())
                    .map(|path| path.to_string_lossy().into_owned()),
            )
        })
    }
}

/// How the app was started.
#[module]
pub struct Launch;

#[module]
impl Launch {
    /// The command line's arguments, the program's path not included.
    /// Anyone can start the app with any arguments: treat them as untrusted.
    pub fn args() -> Vec<String> {
        std::env::args().skip(1).collect()
    }

    /// The directory the app was started in; empty when unknown.
    pub fn cwd() -> String {
        std::env::current_dir()
            .map(|dir| dir.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    /// Always none: the app keeps its annotation store in its own data
    /// directory, and nowhere else. Headless tests, which run without a data
    /// directory, stand in for this to give the store a directory of theirs.
    pub fn store_dir_for_tests() -> Option<String> {
        None
    }
}

/// Saving a file the user edited. nsh's `fs` cannot set a file's
/// permissions, and writes at most 8 MiB (nsh 0.9.0).
#[module]
pub struct Files;

#[module]
impl Files {
    /// Replaces the existing file at `path` with `text` (UTF-8): writes a
    /// temporary file in the same directory, gives it the file's
    /// permissions, and renames it over the file, so a failure leaves the
    /// old file whole. A symlink stays a symlink: its target is replaced.
    /// Resolves with the saved file's size and mtime, or with why it was not
    /// saved (`conflict`): the file's size is not `size` or its mtime not
    /// `mtime_ms` (as `fs.stat` gives them), so it changed since the caller
    /// read it, or another program changed it during the save. A conflict
    /// never replaces the other program's file; where both versions are
    /// kept, the reason names both paths.
    pub fn save(path: String, text: String, size: f64, mtime_ms: f64) -> Later<SaveOutcome> {
        Later::new(async move {
            let outcome = blocking(move || save(&path, &text, Expected { size, mtime_ms }))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(match outcome {
                Outcome::Written { size, mtime_ms } => SaveOutcome {
                    conflict: None,
                    size,
                    mtime_ms,
                },
                Outcome::Conflict(reason) => SaveOutcome {
                    conflict: Some(reason),
                    size: 0.0,
                    mtime_ms: 0.0,
                },
            })
        })
    }

    /// Whether the file or folder at `path` can be read by the user: a file
    /// is opened, a folder is listed. Permission is the user's, not only the
    /// mode bits (an ACL can allow or refuse), and opening a folder is what
    /// the tree will do. Resolves `false` for a missing path or another kind
    /// of file.
    pub fn readable(path: String) -> Later<bool> {
        Later::new(async move {
            blocking(move || readable(&path)).await.map_err(|e| e.to_string())
        })
    }

    /// Whether the user may write the file at `path`: it is opened for
    /// writing, which changes nothing in it. A missing file, which a save
    /// creates, is writable only when the user may create it in its
    /// directory (of a dangling link, the target's); with no such directory
    /// it is not.
    pub fn writable(path: String) -> Later<bool> {
        Later::new(async move {
            blocking(move || writable(&path)).await.map_err(|e| e.to_string())
        })
    }

    /// Creates the file at `path` with `text` (UTF-8), as the user's save of
    /// a file that was deleted: the text goes to a temporary file in the
    /// directory, which is then hard-linked at the path, so no partial file
    /// shows and nothing is written over a file another program made there
    /// meanwhile (`conflict`). Rejects when the directory is gone.
    pub fn create(path: String, text: String) -> Later<SaveOutcome> {
        Later::new(async move {
            let outcome = blocking(move || create(&path, &text))
                .await
                .map_err(|e| e.to_string())??;
            Ok::<_, String>(match outcome {
                Outcome::Written { size, mtime_ms } => SaveOutcome {
                    conflict: None,
                    size,
                    mtime_ms,
                },
                Outcome::Conflict(reason) => SaveOutcome {
                    conflict: Some(reason),
                    size: 0.0,
                    mtime_ms: 0.0,
                },
            })
        })
    }
}

/// `Files.readable`.
fn readable(path: &str) -> bool {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_dir() => std::fs::read_dir(path).is_ok(),
        Ok(meta) if meta.is_file() => std::fs::File::open(path).is_ok(),
        _ => false,
    }
}

/// `Files.writable`.
fn writable(path: &str) -> bool {
    match std::fs::OpenOptions::new().write(true).open(path) {
        Ok(_) => true,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            link_end(std::path::Path::new(path))
                .is_some_and(|end| end.parent().is_some_and(can_create_in))
        }
        Err(_) => false,
    }
}

/// Where `path` leads: the end of its chain of symbolic links, which need not
/// exist. `None` for a chain too long to be followed.
fn link_end(path: &std::path::Path) -> Option<std::path::PathBuf> {
    let mut path = path.to_path_buf();
    for _ in 0..40 {
        match std::fs::read_link(&path) {
            // A relative target starts from the link's directory.
            Ok(target) => path = path.parent()?.join(target),
            Err(_) => return Some(path),
        }
    }
    None
}

/// Whether `dir` is a directory the user may create a file in, asked of the
/// system so that nothing is written there.
#[cfg(unix)]
fn can_create_in(dir: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;

    let Ok(name) = std::ffi::CString::new(dir.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: `name` is a NUL-terminated string that outlives the call.
    dir.is_dir() && unsafe { libc::access(name.as_ptr(), libc::W_OK | libc::X_OK) } == 0
}

/// Windows says by the directory's access list (its read-only attribute does
/// not stop files being made in it): the directory is opened asking for the
/// right to add a file, which writes nothing.
#[cfg(windows)]
fn can_create_in(dir: &std::path::Path) -> bool {
    use std::os::windows::fs::OpenOptionsExt;

    const FILE_ADD_FILE: u32 = 0x0002;
    /// What `CreateFileW` needs to open a directory.
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    dir.is_dir()
        && std::fs::OpenOptions::new()
            .access_mode(FILE_ADD_FILE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(dir)
            .is_ok()
}

/// `Files.create`.
fn create(path: &str, text: &str) -> Saved {
    use std::io::Write;

    let target = std::path::Path::new(path);
    let dir = target
        .parent()
        .ok_or_else(|| format!("{path} has no directory"))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let temp = dir.join(format!(
        ".{name}.comonad-{}-{stamp}.tmp",
        std::process::id()
    ));
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }
    let linked = std::fs::hard_link(&temp, target);
    let stamp = std::fs::metadata(&temp).map(|m| stamp_of(&m));
    let _ = std::fs::remove_file(&temp);
    match linked {
        Ok(()) => {
            let (size, mtime_ms) = stamp.map_err(|e| e.to_string())?;
            Ok(Outcome::Written { size, mtime_ms })
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(Outcome::Conflict(format!(
            "{path} was created on disk meanwhile"
        ))),
        Err(e) => Err(e.to_string()),
    }
}

/// How `Files.save` went.
#[derive(JsObject)]
pub struct SaveOutcome {
    /// Why it was not saved (a conflict); `null` once saved.
    pub conflict: Option<String>,
    /// The size of the file it wrote (0 for a conflict).
    pub size: f64,
    /// The mtime of the file it wrote, as `fs.stat`'s `mtimeMs` (0 for a
    /// conflict): what is at the path now is that file only while its size
    /// and mtime are these.
    pub mtime_ms: f64,
}

/// The size and mtime the caller read the file with.
#[derive(Clone, Copy)]
struct Expected {
    size: f64,
    mtime_ms: f64,
}

impl Expected {
    /// Whether `meta` still has them; the mtime to within a millisecond, as
    /// `fs.stat`'s `mtimeMs` may round it.
    fn matches(&self, meta: &std::fs::Metadata) -> bool {
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs_f64() * 1000.0);
        meta.len() as f64 == self.size && mtime_ms.is_some_and(|m| (m - self.mtime_ms).abs() < 1.0)
    }
}

/// Where a save stands, for tests to act between its steps.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Step {
    /// The original was moved aside and found as expected.
    MovedAside,
    /// The new file is in the original's place; the original is still aside.
    Linked,
}

/// How a save went, when it did not fail.
#[derive(Debug, PartialEq)]
enum Outcome {
    /// The new file is at the path, with this size and mtime.
    Written { size: f64, mtime_ms: f64 },
    /// Refused, with why: nothing was written over another program's file.
    Conflict(String),
}

impl Outcome {
    #[cfg(test)]
    fn conflict(&self) -> Option<&str> {
        match self {
            Outcome::Conflict(reason) => Some(reason),
            Outcome::Written { .. } => None,
        }
    }
}

type Saved = Result<Outcome, String>;

/// The size and mtime (in milliseconds) of `meta`.
fn stamp_of(meta: &std::fs::Metadata) -> (f64, f64) {
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or_default();
    (meta.len() as f64, mtime_ms)
}

/// Refused because the file changed before it was replaced.
fn changed(path: &str) -> Outcome {
    Outcome::Conflict(format!("{path} changed on disk since it was read"))
}

fn save(path: &str, text: &str, expected: Expected) -> Saved {
    save_with(path, text, expected, &|_| {})
}

/// `save`, calling `between` at each `Step`.
///
/// Threat model: the save is manual and the disk is the source of truth, so
/// a change made by another program is shown as a conflict and the user
/// decides. The save does not try to be safe against another program
/// writing the same file during its own few milliseconds: such a write is
/// accepted, and disk sync shows it afterwards as a change on disk. What it
/// does guarantee:
/// - no step renames or writes over the path: the new file gets there with
///   a hard link, which fails rather than replaces;
/// - no data is deleted on a failure or in doubt: once the original is
///   moved aside, anything unexpected keeps it (the `.orig` file) and the
///   conflict or error names it. Only a plain success removes it.
///
/// A rename cannot compare and replace in one step, so the file is replaced
/// in steps that each refuse to lose a change made by another program:
/// 1. the new text goes to a temporary file;
/// 2. the original is renamed aside (atomic): from then on nothing new can
///    land on it through its path, and its size and mtime are checked;
/// 3. the temporary file is hard-linked at the path, which fails, rather
///    than replaces, when another program created a file there meanwhile;
/// 4. the original aside is checked again (a program that had it open may
///    have written to it): changed, it is kept beside the new file, and the
///    conflict names both.
fn save_with(path: &str, text: &str, expected: Expected, between: &dyn Fn(Step)) -> Saved {
    use std::io::Write;

    let target = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{path} is not a file"));
    }
    if !expected.matches(&meta) {
        return Ok(changed(path));
    }
    let dir = target
        .parent()
        .ok_or_else(|| format!("{path} has no directory"))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let unique = format!("{}-{stamp}", std::process::id());
    let temp = dir.join(format!(".{name}.comonad-{unique}.tmp"));
    let aside = dir.join(format!(".{name}.comonad-{unique}.orig"));

    // 1. The new text, with the original's permissions.
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::set_permissions(&temp, meta.permissions())
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }

    // 2. The original aside, checked there.
    if let Err(e) = std::fs::rename(&target, &aside) {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }
    let moved = match std::fs::metadata(&aside) {
        Ok(moved) if expected.matches(&moved) => moved,
        Ok(_) => {
            let _ = std::fs::remove_file(&temp);
            return put_back(&aside, &target)
                .map(|kept| kept.map_or_else(|| changed(path), Outcome::Conflict));
        }
        Err(e) => {
            let _ = std::fs::remove_file(&temp);
            return put_back(&aside, &target)
                .and_then(|kept| kept.map(Outcome::Conflict).ok_or(e.to_string()));
        }
    };
    between(Step::MovedAside);

    // 3. The new file at the path, unless another program made one there.
    if let Err(e) = std::fs::hard_link(&temp, &target) {
        let _ = std::fs::remove_file(&temp);
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            // Theirs stays at the path, and the original stays aside.
            return Ok(Outcome::Conflict(both_kept(&target, &aside)));
        }
        return put_back(&aside, &target)
            .and_then(|kept| kept.map(Outcome::Conflict).ok_or(e.to_string()));
    }
    // The file now at the path, as written: the temporary name is the same file.
    let written = std::fs::metadata(&temp).map(|m| stamp_of(&m));
    let _ = std::fs::remove_file(&temp);
    let Ok((size, mtime_ms)) = written else {
        return Ok(Outcome::Conflict(both_kept(&target, &aside)));
    };
    between(Step::Linked);

    // 4. Written to through an open handle meanwhile: both versions stay, the user decides.
    if !unchanged(&aside, &moved) {
        return Ok(Outcome::Conflict(both_kept(&target, &aside)));
    }
    let _ = std::fs::remove_file(&aside);
    Ok(Outcome::Written { size, mtime_ms })
}

/// Whether the file at `aside` still has the size and mtime of `moved`.
fn unchanged(aside: &std::path::Path, moved: &std::fs::Metadata) -> bool {
    std::fs::metadata(aside).is_ok_and(|after| stamp_of(&after) == stamp_of(moved))
}

/// The conflict when the file at `target` and the other program's version at `aside` are both kept.
fn both_kept(target: &std::path::Path, aside: &std::path::Path) -> String {
    format!(
        "{} changed during the save: both versions are kept, the file as it is now at {} and the other at {}",
        target.display(),
        target.display(),
        aside.display()
    )
}

/// Links the original at `aside` back at `target` (never over a file there):
/// `Ok(None)` once back; `Ok(Some(reason))` when another program made a file
/// at `target` meanwhile, so both are kept.
fn put_back(aside: &std::path::Path, target: &std::path::Path) -> Result<Option<String>, String> {
    match std::fs::hard_link(aside, target) {
        Ok(()) => {
            let _ = std::fs::remove_file(aside);
            Ok(None)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            Ok(Some(both_kept(target, aside)))
        }
        Err(e) => Err(format!("{e}; the file is kept as {}", aside.display())),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{Expected, Step, create, readable, save, save_with, writable};
    use std::os::unix::fs::PermissionsExt;

    /// The file's size and mtime now, as a caller that just read it has them.
    fn expected(file: &std::path::Path) -> Expected {
        let meta = std::fs::metadata(file).unwrap();
        let mtime = meta
            .modified()
            .unwrap()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap();
        Expected {
            size: meta.len() as f64,
            mtime_ms: mtime.as_secs_f64() * 1000.0,
        }
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("comonad-save-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn save_keeps_the_permissions_and_leaves_no_temporary_file() {
        let dir = temp_dir("mode");
        let file = dir.join("run.sh");
        std::fs::write(&file, "old\n").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o750)).unwrap();

        assert_eq!(
            save(file.to_str().unwrap(), "new\n", expected(&file))
                .unwrap()
                .conflict(),
            None
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new\n");
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o7777,
            0o750
        );
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_through_a_symlink_replaces_its_target() {
        let dir = temp_dir("link");
        let target = dir.join("target.txt");
        let link = dir.join("link.txt");
        std::fs::write(&target, "old\n").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();

        assert_eq!(
            save(link.to_str().unwrap(), "new\n", expected(&target))
                .unwrap()
                .conflict(),
            None
        );
        assert!(
            std::fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_makes_a_missing_file_and_leaves_no_temporary_file() {
        let dir = temp_dir("create");
        let file = dir.join("back.txt");
        assert_eq!(
            create(file.to_str().unwrap(), "mine\n").unwrap().conflict(),
            None
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "mine\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn create_never_writes_over_a_file_that_is_there() {
        let dir = temp_dir("create-there");
        let file = dir.join("there.txt");
        std::fs::write(&file, "theirs\n").unwrap();
        assert!(
            create(file.to_str().unwrap(), "mine\n")
                .unwrap()
                .conflict()
                .is_some()
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn readable_sees_files_folders_and_missing_paths() {
        let dir = temp_dir("readable");
        let file = dir.join("a.txt");
        std::fs::write(&file, "text\n").unwrap();
        assert!(readable(file.to_str().unwrap()));
        assert!(readable(dir.to_str().unwrap()));
        assert!(!readable(dir.join("missing.txt").to_str().unwrap()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writable_follows_the_permission_and_changes_nothing() {
        let dir = temp_dir("writable");
        let file = dir.join("a.txt");
        std::fs::write(&file, "text\n").unwrap();
        let shut = dir.join("shut");
        std::fs::create_dir(&shut).unwrap();
        let path = |p: &std::path::Path| writable(p.to_str().unwrap());
        let mode = |p: &std::path::Path, mode: u32| {
            std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode)).unwrap();
        };
        assert!(path(&file));
        assert!(path(&dir.join("missing.txt")));
        assert!(!path(&dir.join("no-such-dir").join("missing.txt")));
        assert!(!path(&file.join("under-a-file.txt")));
        // Asking wrote nothing.
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "text\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
        // A link to a missing file is created where it points.
        let link = |name: &str, to: &str| {
            std::os::unix::fs::symlink(to, dir.join(name)).unwrap();
            dir.join(name)
        };
        let open_link = link("open-link", "not-there.txt");
        let shut_link = link("shut-link", "shut/not-there.txt");
        let chain = link("chain", "shut-link");
        let nowhere = link("nowhere", "no-such-dir/not-there.txt");
        let circle = link("circle", "circle");
        assert!(path(&open_link));
        assert!(path(&shut_link));
        assert!(!path(&nowhere));
        assert!(!path(&circle));

        mode(&file, 0o444);
        mode(&shut, 0o555);
        // Root may write whatever the mode says.
        let root = std::fs::File::create(shut.join("probe")).is_ok();
        assert_eq!(path(&file), root);
        assert_eq!(path(&shut.join("missing.txt")), root);
        assert_eq!(path(&shut_link), root);
        assert_eq!(path(&chain), root);
        assert!(path(&open_link));
        mode(&shut, 0o755);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_refuses_a_missing_file() {
        let dir = temp_dir("missing");
        let none = Expected {
            size: 0.0,
            mtime_ms: 0.0,
        };
        assert!(save(dir.join("missing.txt").to_str().unwrap(), "new\n", none).is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_refuses_a_file_that_changed_since_it_was_read() {
        let dir = temp_dir("changed");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);
        std::fs::write(&file, "theirs, longer\n").unwrap();

        assert!(
            save(file.to_str().unwrap(), "mine\n", read)
                .unwrap()
                .conflict()
                .is_some()
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs, longer\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_keeps_a_file_another_program_creates_while_the_original_is_aside() {
        let dir = temp_dir("created");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);

        let theirs = |step: Step| {
            if step == Step::MovedAside {
                std::fs::write(&file, "theirs\n").unwrap();
            }
        };
        let outcome = save_with(file.to_str().unwrap(), "mine\n", read, &theirs).unwrap();
        let reason = outcome.conflict().unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs\n");
        // In doubt, nothing is deleted: the original stays aside, named in the conflict.
        let kept: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p != &file)
            .collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(std::fs::read_to_string(&kept[0]).unwrap(), "old\n");
        assert!(reason.contains(&*kept[0].to_string_lossy()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_keeps_both_versions_when_the_original_is_written_through_an_open_handle() {
        use std::io::Write;
        let dir = temp_dir("handle");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);
        // Another program has the file open before the save starts.
        let handle = std::cell::RefCell::new(
            std::fs::OpenOptions::new()
                .append(true)
                .open(&file)
                .unwrap(),
        );

        let theirs = |step: Step| {
            if step == Step::Linked {
                handle.borrow_mut().write_all(b"theirs\n").unwrap();
            }
        };
        let outcome = save_with(file.to_str().unwrap(), "mine\n", read, &theirs).unwrap();
        let reason = outcome.conflict().unwrap();
        // The new file stays at the path; theirs is kept beside it, and the reason names both.
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "mine\n");
        let kept: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p != &file)
            .collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(std::fs::read_to_string(&kept[0]).unwrap(), "old\ntheirs\n");
        assert!(reason.contains(&*file.to_string_lossy()));
        assert!(reason.contains(&*kept[0].to_string_lossy()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_puts_back_an_original_replaced_before_it_was_moved_aside() {
        let dir = temp_dir("replaced");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);
        // Replaced (a rename over it, as editors save) after the caller read it.
        let other = dir.join("other.txt");
        std::fs::write(&other, "theirs, longer\n").unwrap();
        std::fs::rename(&other, &file).unwrap();

        assert!(
            save(file.to_str().unwrap(), "mine\n", read)
                .unwrap()
                .conflict()
                .is_some()
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs, longer\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_reports_the_size_and_mtime_of_the_file_it_wrote() {
        let dir = temp_dir("stamp");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();

        let outcome = save(file.to_str().unwrap(), "newer\n", expected(&file)).unwrap();
        let now = expected(&file);
        assert_eq!(
            outcome,
            super::Outcome::Written {
                size: now.size,
                mtime_ms: now.mtime_ms
            }
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_keeps_an_original_written_through_an_open_handle_when_a_file_appears_at_the_path() {
        use std::io::Write;
        let dir = temp_dir("handle-created");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);
        let handle = std::cell::RefCell::new(
            std::fs::OpenOptions::new()
                .append(true)
                .open(&file)
                .unwrap(),
        );

        // Once the original is aside: written through the handle, and a new file made at the path.
        let theirs = |step: Step| {
            if step == Step::MovedAside {
                handle.borrow_mut().write_all(b"theirs\n").unwrap();
                std::fs::write(&file, "another\n").unwrap();
            }
        };
        let outcome = save_with(file.to_str().unwrap(), "mine\n", read, &theirs).unwrap();
        let reason = outcome.conflict().unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "another\n");
        let kept: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p != &file)
            .collect();
        assert_eq!(kept.len(), 1);
        assert_eq!(std::fs::read_to_string(&kept[0]).unwrap(), "old\ntheirs\n");
        assert!(reason.contains(&*kept[0].to_string_lossy()));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
