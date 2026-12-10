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
    /// Whether the file changed since it was read is the caller's check.
    pub fn save(path: String, text: String) -> Later<()> {
        Later::new(async move {
            blocking(move || save(&path, &text))
                .await
                .map_err(|e| e.to_string())?
        })
    }
}

fn save(path: &str, text: &str) -> Result<(), String> {
    use std::io::Write;

    let target = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{path} is not a file"));
    }
    let dir = target.parent().ok_or_else(|| format!("{path} has no directory"))?;
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let temp = dir.join(format!(".{name}.comonad-{}-{stamp}.tmp", std::process::id()));

    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::set_permissions(&temp, meta.permissions())?;
        std::fs::rename(&temp, &target)
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(e.to_string());
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::save;
    use std::os::unix::fs::PermissionsExt;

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

        save(file.to_str().unwrap(), "new\n").unwrap();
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

        save(link.to_str().unwrap(), "new\n").unwrap();
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_refuses_a_missing_file() {
        let dir = temp_dir("missing");
        assert!(save(dir.join("missing.txt").to_str().unwrap(), "new\n").is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
