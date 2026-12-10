//! Comonad's Rust, an nshm of its own (`nsh.json` `"dependencies"`): what
//! the app imports from `comonad-native`. It holds only what nsh 0.9.0 does
//! not give TSX: the system's folder dialog and the app's command line.
//! The TypeScript declarations are generated into
//! `.nsh/types/comonad-native.d.ts`.

use nsh_core::file_dialog::OpenDialog;
use nsh_core::prelude::*;

/// What the nshm exports to TSX, imported from `comonad-native`.
#[native_module("comonad-native")]
fn native(registry: &mut Registry) {
    registry.module::<Folders>().module::<Launch>().module::<Dirs>();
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
