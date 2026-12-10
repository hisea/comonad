//! Comonad's Rust, an nshm of its own (`nsh.json` `"dependencies"`): what
//! the app imports from `comonad-native`. It holds only what nsh 0.9.0 does
//! not give TSX: the system's folder dialog, the app's command line, listing
//! a very large directory and saving a file in place.
//! The TypeScript declarations are generated into
//! `.nsh/types/comonad-native.d.ts`.

use nsh_core::file_dialog::OpenDialog;
use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `comonad-native`.
#[native_module("comonad-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<Folders>()
        .module::<Launch>()
        .module::<Dirs>()
        .module::<Files>();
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
    /// Resolves `false`, writing nothing, when the file's size is not `size`
    /// or its mtime not `mtime_ms` (as `fs.stat` gives them), checked first
    /// and again just before the rename: it changed since the caller read it.
    pub fn save(path: String, text: String, size: f64, mtime_ms: f64) -> Later<bool> {
        Later::new(async move {
            blocking(move || save(&path, &text, Expected { size, mtime_ms }))
                .await
                .map_err(|e| e.to_string())?
        })
    }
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

fn save(path: &str, text: &str, expected: Expected) -> Result<bool, String> {
    save_with(path, text, expected, &|_| {})
}

/// `save`, calling `between` at each `Step`.
///
/// A rename cannot compare and replace in one step, so the file is replaced
/// in steps that each refuse to lose a change made by another program:
/// 1. the new text goes to a temporary file;
/// 2. the original is renamed aside (atomic): from then on nothing new can
///    land on it through its path, and its size and mtime are checked;
/// 3. the temporary file is hard-linked at the path, which fails, rather
///    than replaces, when another program created a file there meanwhile;
/// 4. the original aside is checked again (a program that had it open may
///    have written to it): changed, it is put back over the new file.
///
/// A refused save resolves `false` with the other program's file at the
/// path; the user's text is still in the editor, never lost. Left is only
/// a write through a handle opened before step 2 and made after step 4,
/// which no replace-by-rename can see.
fn save_with(path: &str, text: &str, expected: Expected, between: &dyn Fn(Step)) -> Result<bool, String> {
    use std::io::Write;

    let target = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{path} is not a file"));
    }
    if !expected.matches(&meta) {
        return Ok(false);
    }
    let dir = target.parent().ok_or_else(|| format!("{path} has no directory"))?;
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let unique = format!("{}-{stamp}", std::process::id());
    let temp = dir.join(format!(".{name}.comonad-{unique}.tmp"));
    let aside = dir.join(format!(".{name}.comonad-{unique}.orig"));

    // 1. The new text, with the original's permissions.
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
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
            return put_back(&aside, &target).map(|()| false);
        }
        Err(e) => {
            let _ = std::fs::remove_file(&temp);
            return put_back(&aside, &target).and(Err(e.to_string()));
        }
    };
    between(Step::MovedAside);

    // 3. The new file at the path, unless another program made one there.
    if let Err(e) = std::fs::hard_link(&temp, &target) {
        let _ = std::fs::remove_file(&temp);
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            // Theirs stays; the original aside is older than it.
            let _ = std::fs::remove_file(&aside);
            return Ok(false);
        }
        return put_back(&aside, &target).and(Err(e.to_string()));
    }
    let _ = std::fs::remove_file(&temp);
    between(Step::Linked);

    // 4. Written to through an open handle meanwhile: theirs goes back.
    let after = std::fs::metadata(&aside).map_err(|e| e.to_string())?;
    if after.len() != moved.len() || after.modified().ok() != moved.modified().ok() {
        std::fs::rename(&aside, &target).map_err(|e| e.to_string())?;
        return Ok(false);
    }
    let _ = std::fs::remove_file(&aside);
    Ok(true)
}

/// Moves the original at `aside` back to `target`, unless another program
/// made a file at `target` meanwhile: then both are kept, and the error says
/// where the original is.
fn put_back(aside: &std::path::Path, target: &std::path::Path) -> Result<(), String> {
    match std::fs::hard_link(aside, target) {
        Ok(()) => {
            let _ = std::fs::remove_file(aside);
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(format!(
            "{} was replaced while it was saved; the version before is kept as {}",
            target.display(),
            aside.display()
        )),
        Err(e) => Err(format!("{e}; the file is kept as {}", aside.display())),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{Expected, Step, save, save_with};
    use std::os::unix::fs::PermissionsExt;

    /// The file's size and mtime now, as a caller that just read it has them.
    fn expected(file: &std::path::Path) -> Expected {
        let meta = std::fs::metadata(file).unwrap();
        let mtime = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap();
        Expected { size: meta.len() as f64, mtime_ms: mtime.as_secs_f64() * 1000.0 }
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

        assert!(save(file.to_str().unwrap(), "new\n", expected(&file)).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new\n");
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o7777, 0o750);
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

        assert!(save(link.to_str().unwrap(), "new\n", expected(&target)).unwrap());
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_refuses_a_missing_file() {
        let dir = temp_dir("missing");
        let none = Expected { size: 0.0, mtime_ms: 0.0 };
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

        assert!(!save(file.to_str().unwrap(), "mine\n", read).unwrap());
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
        assert!(!save_with(file.to_str().unwrap(), "mine\n", read, &theirs).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_puts_back_an_original_written_through_an_open_handle() {
        use std::io::Write;
        let dir = temp_dir("handle");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "old\n").unwrap();
        let read = expected(&file);
        // Another program has the file open before the save starts.
        let handle = std::cell::RefCell::new(std::fs::OpenOptions::new().append(true).open(&file).unwrap());

        let theirs = |step: Step| {
            if step == Step::Linked {
                handle.borrow_mut().write_all(b"theirs\n").unwrap();
            }
        };
        assert!(!save_with(file.to_str().unwrap(), "mine\n", read, &theirs).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "old\ntheirs\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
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

        assert!(!save(file.to_str().unwrap(), "mine\n", read).unwrap());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "theirs, longer\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
