//! Whether the system clipboard was written: nsh gives no change count, and a
//! copy that takes a moment to build must not land on top of one made
//! meanwhile by a field, the editor, a native menu or another application
//! (`src/app/clipboard.ts`).

use nsh_core::prelude::*;

/// The system clipboard's state.
#[module]
pub struct Pasteboard;

#[module]
impl Pasteboard {
    /// A number that changes when anything writes the clipboard:
    /// `NSPasteboard`'s change count on macOS, the clipboard sequence number on
    /// Windows. Always 0 elsewhere, where only the app's own writes are known.
    pub fn change_count() -> Later<f64> {
        Later::new(async move { Ok::<_, String>(change_count()) })
    }
}

#[cfg(target_os = "macos")]
fn change_count() -> f64 {
    objc2_app_kit::NSPasteboard::generalPasteboard().changeCount() as f64
}

#[cfg(windows)]
fn change_count() -> f64 {
    #[link(name = "user32")]
    unsafe extern "system" {
        safe fn GetClipboardSequenceNumber() -> u32;
    }
    f64::from(GetClipboardSequenceNumber())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn change_count() -> f64 {
    0.0
}
