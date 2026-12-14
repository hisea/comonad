//! File operations for the tree, off the engine thread: new files and
//! folders, renames and moves, duplicates, and deletion to the system trash.
//!
//! Every operation is given the open folder's root and refuses a path outside
//! it. Symlinks are never followed out of the folder: a symlink is moved or
//! deleted as the link itself, and a duplicate copies the link rather than
//! its target. A rename that only changes a name's case works on a
//! case-insensitive file system by moving the entry through a temporary name.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Component, Path, PathBuf};

use nsh_core::prelude::*;

/// How deleting to the trash went.
#[derive(JsObject)]
pub struct DeleteResult {
    /// The platform can put the item back from the trash (Linux and Windows).
    pub restorable: bool,
    /// What the trash calls the item, for `restore`; empty when it is unknown.
    pub trash_id: String,
}

/// File operations for the tree.
#[module]
pub struct FileOps;

#[module]
impl FileOps {
    /// Creates the file at `path` (empty, or with `text`) and its missing
    /// folders, inside `root`. Fails when something is already there.
    pub fn create_file(root: String, path: String, text: String) -> Later<()> {
        Later::new(async move {
            blocking(move || create_file(&root, &path, &text))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Creates the folder at `path` and its missing parents, inside `root`.
    pub fn create_folder(root: String, path: String) -> Later<()> {
        Later::new(async move {
            blocking(move || create_folder(&root, &path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Renames or moves the entry at `from` to `to`, both inside `root`.
    pub fn rename(root: String, from: String, to: String) -> Later<()> {
        Later::new(async move {
            blocking(move || rename(&root, &from, &to))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Copies the file or folder at `from` to `to`, inside `root`, without
    /// following symlinks.
    pub fn duplicate(root: String, from: String, to: String) -> Later<()> {
        Later::new(async move {
            blocking(move || duplicate(&root, &from, &to))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Moves the entry at `path`, inside `root`, to the system trash.
    pub fn delete(root: String, path: String) -> Later<DeleteResult> {
        Later::new(async move {
            blocking(move || delete(&root, &path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Puts a trashed item back at `path`, inside `root`, where the platform
    /// can (Linux and Windows).
    pub fn restore(root: String, path: String, trash_id: String) -> Later<()> {
        Later::new(async move {
            blocking(move || restore(&root, &path, &trash_id))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Shows the entry at `path` in the system's file manager, selected where
    /// the platform selects a file (Finder, Explorer).
    pub fn reveal(path: String) -> Later<()> {
        Later::new(async move {
            blocking(move || reveal(&path))
                .await
                .map_err(|e| e.to_string())?
        })
    }

    /// Whether `restore` can put a deleted item back on this platform.
    pub fn restore_supported() -> bool {
        restore_supported()
    }
}

fn restore_supported() -> bool {
    cfg!(any(
        target_os = "windows",
        all(
            unix,
            not(target_os = "macos"),
            not(target_os = "ios"),
            not(target_os = "android")
        )
    ))
}

/// The absolute path `path`, which must be inside `root` and must not be the
/// root itself. `parent_may_be_missing` allows a new nested file or folder:
/// the nearest existing parent is checked instead.
fn inside(root: &str, path: &str, parent_may_be_missing: bool) -> Result<PathBuf, String> {
    let root_path = fs::canonicalize(root).map_err(|e| format!("{root}: {e}"))?;
    let given = Path::new(path);
    if !given.is_absolute() {
        return Err(format!("{path} is not an absolute path"));
    }
    if given
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
    {
        return Err(format!("{path} leaves the folder"));
    }
    let parent = given.parent().ok_or_else(|| format!("{path} has no folder"))?;
    let anchor = if parent_may_be_missing {
        nearest_existing(parent).ok_or_else(|| format!("{path} has no existing folder"))?
    } else {
        parent.to_path_buf()
    };
    let real_parent = fs::canonicalize(&anchor).map_err(|e| format!("{}: {e}", anchor.display()))?;
    if !real_parent.starts_with(&root_path) {
        return Err(format!("{path} is outside {}", root_path.display()));
    }
    if given == root_path {
        return Err("the open folder itself cannot be changed here".to_owned());
    }
    Ok(given.to_path_buf())
}

fn nearest_existing(path: &Path) -> Option<PathBuf> {
    let mut current = Some(path);
    while let Some(p) = current {
        if p.exists() {
            return Some(p.to_path_buf());
        }
        current = p.parent();
    }
    None
}

fn create_file(root: &str, path: &str, text: &str) -> Result<(), String> {
    let target = inside(root, path, true)?;
    let parent = target
        .parent()
        .ok_or_else(|| format!("{path} has no folder"))?;
    fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| match e.kind() {
            io::ErrorKind::AlreadyExists => format!("{path} already exists"),
            _ => format!("{path}: {e}"),
        })?;
    use std::io::Write;
    file.write_all(text.as_bytes())
        .map_err(|e| format!("{path}: {e}"))?;
    Ok(())
}

fn create_folder(root: &str, path: &str) -> Result<(), String> {
    let target = inside(root, path, true)?;
    if target.exists() {
        return Err(format!("{path} already exists"));
    }
    fs::create_dir_all(&target).map_err(|e| format!("{path}: {e}"))
}

fn same_entry(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        return match (fs::symlink_metadata(a), fs::symlink_metadata(b)) {
            (Ok(ma), Ok(mb)) => ma.dev() == mb.dev() && ma.ino() == mb.ino(),
            _ => false,
        };
    }
    // The file index that would identify an entry is unstable in std
    // (`windows_by_handle`). Two names are one entry when they sit in one
    // folder, differ only in case, and resolve to one path: canonicalize gives
    // the name as stored on disk. The name check keeps a link to the file,
    // which also resolves to it, from counting.
    #[cfg(windows)]
    {
        let lower = |p: &Path| p.file_name().map(|n| n.to_string_lossy().to_lowercase());
        return a.parent() == b.parent()
            && lower(a).is_some()
            && lower(a) == lower(b)
            && match (fs::canonicalize(a), fs::canonicalize(b)) {
                (Ok(ca), Ok(cb)) => ca == cb,
                _ => false,
            };
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (a, b);
        false
    }
}

fn temporary_beside(target: &Path, what: &str) -> PathBuf {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    parent.join(format!(
        ".{name}.comonad-{what}-{}-{stamp}",
        std::process::id()
    ))
}

fn rename(root: &str, from: &str, to: &str) -> Result<(), String> {
    let source = inside(root, from, false)?;
    let target = inside(root, to, false)?;
    if source == target {
        return Ok(());
    }
    if fs::symlink_metadata(&source).is_err() {
        return Err(format!("{from} no longer exists"));
    }
    if fs::symlink_metadata(&target).is_ok() {
        // A case-only rename on a case-insensitive file system: the target is
        // the same entry. Move it aside first, so the second step cannot see
        // the old name.
        if same_entry(&source, &target) {
            let temporary = temporary_beside(&target, "rename");
            fs::rename(&source, &temporary).map_err(|e| format!("{from}: {e}"))?;
            if let Err(e) = fs::rename(&temporary, &target) {
                let _ = fs::rename(&temporary, &source);
                return Err(format!("{to}: {e}"));
            }
            return Ok(());
        }
        return Err(format!("{to} already exists"));
    }
    if target.parent().is_some_and(|p| p.starts_with(&source)) {
        return Err("a folder cannot be moved into itself".to_owned());
    }
    fs::rename(&source, &target).map_err(|e| format!("{from} -> {to}: {e}"))
}

fn duplicate(root: &str, from: &str, to: &str) -> Result<(), String> {
    let source = inside(root, from, false)?;
    let target = inside(root, to, false)?;
    if target.exists() || fs::symlink_metadata(&target).is_ok() {
        return Err(format!("{to} already exists"));
    }
    if target.starts_with(&source) {
        return Err("a folder cannot be copied into itself".to_owned());
    }
    copy_entry(&source, &target).map_err(|e| format!("{from} -> {to}: {e}"))
}

fn copy_entry(source: &Path, target: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(source)?;
    if meta.file_type().is_symlink() {
        let link = fs::read_link(source)?;
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(link, target)?;
            return Ok(());
        }
        #[cfg(windows)]
        {
            // A link is copied as a link; its target stays where it is.
            let is_dir = fs::metadata(source).map(|m| m.is_dir()).unwrap_or(false);
            if is_dir {
                std::os::windows::fs::symlink_dir(link, target)?;
            } else {
                std::os::windows::fs::symlink_file(link, target)?;
            }
            return Ok(());
        }
        #[cfg(not(any(unix, windows)))]
        {
            let _ = link;
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "symlinks are not copied on this platform",
            ));
        }
    }
    if meta.is_dir() {
        fs::create_dir(target)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            copy_entry(&entry.path(), &target.join(entry.file_name()))?;
        }
        fs::set_permissions(target, meta.permissions())?;
        return Ok(());
    }
    if meta.is_file() {
        let mut input = File::open(source)?;
        let mut output = OpenOptions::new().write(true).create_new(true).open(target)?;
        io::copy(&mut input, &mut output)?;
        drop(output);
        fs::set_permissions(target, meta.permissions())?;
        return Ok(());
    }
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "this kind of entry cannot be duplicated",
    ))
}

fn delete(root: &str, path: &str) -> Result<DeleteResult, String> {
    let target = inside(root, path, false)?;
    if fs::symlink_metadata(&target).is_err() {
        return Err(format!("{path} no longer exists"));
    }
    let restorable = restore_supported();
    #[allow(unused_mut)]
    let mut trash_id = String::new();
    // The trash keeps the item outside the folder, under its own name.
    trash::delete(&target).map_err(|e| format!("{path}: {e}"))?;
    #[cfg(any(
        target_os = "windows",
        all(
            unix,
            not(target_os = "macos"),
            not(target_os = "ios"),
            not(target_os = "android")
        )
    ))]
    {
        if let Ok(items) = trash::os_limited::list() {
            if let Some(item) = items.into_iter().find(|item| {
                item.original_path() == target
                    || fs::canonicalize(item.original_path()).is_ok_and(|p| p == target)
            }) {
                trash_id = item.id.to_string_lossy().into_owned();
            }
        }
    }
    Ok(DeleteResult {
        restorable,
        trash_id,
    })
}

#[allow(dead_code)]
fn os_string(s: String) -> OsString {
    OsString::from(s)
}

fn restore(root: &str, path: &str, trash_id: &str) -> Result<(), String> {
    if !restore_supported() {
        return Err(
            "this platform's trash cannot put files back; the file stays in the trash".to_owned(),
        );
    }
    #[cfg(any(
        target_os = "windows",
        all(
            unix,
            not(target_os = "macos"),
            not(target_os = "ios"),
            not(target_os = "android")
        )
    ))]
    {
        let target = inside(root, path, false)?;
        let items = trash::os_limited::list().map_err(|e| format!("the trash: {e}"))?;
        let wanted = OsString::from(trash_id);
        let item = items.into_iter().find(|item| {
            (!trash_id.is_empty() && item.id == wanted)
                || item.original_path() == target
                || fs::canonicalize(item.original_path()).is_ok_and(|p| p == target)
        });
        let item = item.ok_or_else(|| format!("{path} is no longer in the trash"))?;
        return trash::os_limited::restore_all([item])
            .map_err(|e| format!("cannot restore {path}: {e}"));
    }
    #[cfg(not(any(
        target_os = "windows",
        all(
            unix,
            not(target_os = "macos"),
            not(target_os = "ios"),
            not(target_os = "android")
        )
    )))]
    {
        let _ = (root, path, trash_id);
        Err("this platform's trash cannot put files back".to_owned())
    }
}

fn reveal(path: &str) -> Result<(), String> {
    let target = Path::new(path);
    if !target.exists() {
        return Err(format!("{path} no longer exists"));
    }
    let mut command = if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("open");
        command.arg("-R").arg(path);
        command
    } else if cfg!(target_os = "windows") {
        let mut command = std::process::Command::new("explorer");
        if target.is_file() {
            command.arg(format!("/select,{path}"));
        } else {
            command.arg(path);
        }
        command
    } else {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(target.parent().unwrap_or(target));
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Cannot open the file manager: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "comonad-file-ops-{name}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(&dir).unwrap();
            Temp(fs::canonicalize(&dir).unwrap())
        }

        fn path(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_new_file_creates_its_folders_and_never_replaces_one() {
        let temp = Temp::new("create");
        let root = temp.0.to_string_lossy().into_owned();
        let file = temp.path("a/b/c.ts");
        create_file(&root, &file, "export {};\n").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "export {};\n");
        assert!(create_file(&root, &file, "again").is_err());
        assert!(create_folder(&root, &temp.path("a/b/d")).is_ok());
        assert!(fs::metadata(temp.path("a/b/d")).unwrap().is_dir());
    }

    #[test]
    fn a_rename_moves_files_and_folders_and_refuses_to_replace() {
        let temp = Temp::new("rename");
        let root = temp.0.to_string_lossy().into_owned();
        fs::create_dir(temp.path("src")).unwrap();
        fs::write(temp.path("src/one.ts"), "one").unwrap();
        fs::write(temp.path("two.ts"), "two").unwrap();
        rename(&root, &temp.path("src/one.ts"), &temp.path("src/renamed.ts")).unwrap();
        assert_eq!(fs::read_to_string(temp.path("src/renamed.ts")).unwrap(), "one");
        rename(&root, &temp.path("src"), &temp.path("lib")).unwrap();
        assert_eq!(fs::read_to_string(temp.path("lib/renamed.ts")).unwrap(), "one");
        assert!(rename(&root, &temp.path("two.ts"), &temp.path("lib")).is_err());
        assert!(rename(&root, &temp.path("lib"), &temp.path("lib/inside")).is_err());
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn a_case_only_rename_works_on_a_case_insensitive_file_system() {
        let temp = Temp::new("case");
        let root = temp.0.to_string_lossy().into_owned();
        fs::write(temp.path("readme.md"), "read").unwrap();
        rename(&root, &temp.path("readme.md"), &temp.path("README.md")).unwrap();
        assert_eq!(fs::read_to_string(temp.path("README.md")).unwrap(), "read");
    }

    #[test]
    fn a_duplicate_copies_files_and_folders_without_following_symlinks() {
        let temp = Temp::new("duplicate");
        let root = temp.0.to_string_lossy().into_owned();
        fs::create_dir(temp.path("src")).unwrap();
        fs::write(temp.path("src/one.ts"), "one").unwrap();
        duplicate(&root, &temp.path("src"), &temp.path("src copy")).unwrap();
        assert_eq!(fs::read_to_string(temp.path("src copy/one.ts")).unwrap(), "one");
        duplicate(&root, &temp.path("src/one.ts"), &temp.path("src/two.ts")).unwrap();
        assert_eq!(fs::read_to_string(temp.path("src/two.ts")).unwrap(), "one");

        #[cfg(unix)]
        {
            let outside = Temp::new("outside");
            fs::write(outside.path("secret.txt"), "secret").unwrap();
            std::os::unix::fs::symlink(&outside.0, temp.path("linked")).unwrap();
            duplicate(&root, &temp.path("linked"), &temp.path("linked copy")).unwrap();
            // The copy is a link to the same place, not a folder with the target's files.
            assert!(fs::symlink_metadata(temp.path("linked copy"))
                .unwrap()
                .file_type()
                .is_symlink());
            assert_eq!(fs::read_link(temp.path("linked copy")).unwrap(), outside.0);
        }
    }

    #[test]
    fn a_path_outside_the_root_is_refused() {
        let temp = Temp::new("outside-root");
        let root = temp.0.to_string_lossy().into_owned();
        fs::write(temp.path("inside.txt"), "in").unwrap();
        let outside = Temp::new("another");
        fs::write(outside.path("out.txt"), "out").unwrap();
        let to = outside.path("inside.txt");
        assert!(rename(&root, &temp.path("inside.txt"), &to).is_err());
        assert!(create_file(&root, &to, "x").is_err());
        assert!(delete(&root, &outside.path("out.txt")).is_err());
    }

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    #[test]
    fn delete_puts_the_entry_in_the_trash_and_restore_puts_it_back() {
        let temp = Temp::new("trash");
        let root = temp.0.to_string_lossy().into_owned();
        let file = temp.path("notes.txt");
        fs::write(&file, "keep me").unwrap();
        let deleted = delete(&root, &file).unwrap();
        assert!(deleted.restorable);
        assert!(!Path::new(&file).exists());
        restore(&root, &file, &deleted.trash_id).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "keep me");
    }

    #[test]
    fn duplicating_ten_thousand_files_stays_under_ten_seconds() {
        let _alone = crate::testing::alone();
        let temp = Temp::new("bulk");
        let root = temp.0.to_string_lossy().into_owned();
        let source = temp.path("many");
        fs::create_dir(&source).unwrap();
        for i in 0..10_000 {
            fs::write(format!("{source}/{i}.txt"), b"").unwrap();
        }
        let (took, copied) = crate::testing::timed(|| duplicate(&root, &source, &temp.path("many copy")));
        copied.unwrap();
        crate::testing::expect_within_budget("duplicate 10,000 files", took, Duration::from_secs(10));
        assert_eq!(fs::read_dir(temp.path("many copy")).unwrap().count(), 10_000);
    }
}
