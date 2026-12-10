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
    registry.module::<Folders>().module::<Launch>();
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
