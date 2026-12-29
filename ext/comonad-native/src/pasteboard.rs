//! The system clipboard, for a copy that takes a moment to build: it must not
//! land on top of one made meanwhile by a field, the editor, a native menu or
//! another application (`src/app/clipboard.ts`). nsh gives no change count, and
//! a check made in TSX would leave time for another write before its own.
//!
//! So the check and the write are one function here, run on the platform's main
//! thread, where the app's own copies are made: none of them comes between the
//! two. On Windows the clipboard is held open across both, so nothing else does
//! either. `NSPasteboard` has no such lock: another application has the time
//! between two calls in a row.

use nsh_core::prelude::*;

/// What `write` answers.
const WRITTEN: &str = "written";
/// Something else wrote the clipboard since the count was taken.
const SUPERSEDED: &str = "superseded";
/// Not written: the app's own clipboard (`Clipboard.writeText`) is to be used.
const UNAVAILABLE: &str = "unavailable";

/// The system clipboard's state.
#[module]
pub struct Pasteboard;

#[module]
impl Pasteboard {
    /// A number that changes when anything writes the clipboard:
    /// `NSPasteboard`'s change count on macOS, the clipboard sequence number on
    /// Windows. -1 elsewhere, where there is none.
    pub fn change_count() -> f64 {
        system::change_count()
    }

    /// Puts `text` on the clipboard if its change count is still `expected`,
    /// on the main thread: `"written"`, `"superseded"`, or `"unavailable"` where this cannot write
    /// (no change count, or no running app, as in a headless test, whose
    /// clipboard is not the system's).
    pub async fn write(expected: f64, text: String) -> Result<String, String> {
        run_on_main_thread(move || system::write(expected, &text).to_string())
            .await
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "macos")]
mod system {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;

    use super::{SUPERSEDED, UNAVAILABLE, WRITTEN};

    pub fn change_count() -> f64 {
        NSPasteboard::generalPasteboard().changeCount() as f64
    }

    pub fn write(expected: f64, text: &str) -> &'static str {
        let running = MainThreadMarker::new()
            .is_some_and(|main| NSApplication::sharedApplication(main).isRunning());
        if !running {
            return UNAVAILABLE;
        }
        write_to(&NSPasteboard::generalPasteboard(), expected, text)
    }

    pub(super) fn write_to(board: &NSPasteboard, expected: f64, text: &str) -> &'static str {
        let text = NSString::from_str(text);
        if board.changeCount() as f64 != expected {
            return SUPERSEDED;
        }
        board.clearContents();
        // SAFETY: a constant string AppKit defines.
        let kind = unsafe { NSPasteboardTypeString };
        if board.setString_forType(&text, kind) {
            WRITTEN
        } else {
            UNAVAILABLE
        }
    }
}

#[cfg(windows)]
mod system {
    use std::ffi::c_void;
    use std::ptr::null_mut;

    use super::{SUPERSEDED, UNAVAILABLE, WRITTEN};

    type Handle = *mut c_void;

    #[link(name = "user32")]
    unsafe extern "system" {
        safe fn GetClipboardSequenceNumber() -> u32;
        fn OpenClipboard(owner: Handle) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, data: Handle) -> Handle;
        fn CreateWindowExW(
            ex_style: u32,
            class: *const u16,
            name: *const u16,
            style: u32,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            parent: Handle,
            menu: Handle,
            instance: Handle,
            param: Handle,
        ) -> Handle;
        fn DestroyWindow(window: Handle) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalLock(memory: Handle) -> *mut u16;
        fn GlobalUnlock(memory: Handle) -> i32;
        fn GlobalFree(memory: Handle) -> Handle;
    }

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 2;

    pub fn change_count() -> f64 {
        f64::from(GetClipboardSequenceNumber())
    }

    pub fn write(expected: f64, text: &str) -> &'static str {
        let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
        let class: Vec<u16> = "STATIC".encode_utf16().chain([0]).collect();
        // SAFETY: the calls are made as Win32 documents them. The window is
        // message-only and owns the clipboard: without an owner a write fails.
        unsafe {
            let message_only = -3isize as Handle;
            let window = CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                0,
                0,
                0,
                0,
                0,
                message_only,
                null_mut(),
                null_mut(),
                null_mut(),
            );
            if window.is_null() {
                return UNAVAILABLE;
            }
            let mut result = UNAVAILABLE;
            // While it is open, no one else writes.
            if OpenClipboard(window) != 0 {
                if change_count() != expected {
                    result = SUPERSEDED;
                } else {
                    let memory = GlobalAlloc(GMEM_MOVEABLE, text.len() * 2);
                    let target = if memory.is_null() {
                        null_mut()
                    } else {
                        GlobalLock(memory)
                    };
                    if !target.is_null() {
                        std::ptr::copy_nonoverlapping(text.as_ptr(), target, text.len());
                        GlobalUnlock(memory);
                    }
                    if !target.is_null()
                        && EmptyClipboard() != 0
                        && !SetClipboardData(CF_UNICODETEXT, memory).is_null()
                    {
                        // The clipboard owns the memory now.
                        result = WRITTEN;
                    } else if !memory.is_null() {
                        GlobalFree(memory);
                    }
                }
                CloseClipboard();
            }
            DestroyWindow(window);
            result
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    pub fn change_count() -> f64 {
        -1.0
    }

    pub fn write(_: f64, _: &str) -> &'static str {
        super::UNAVAILABLE
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;

    use super::{system::write_to, *};

    /// On a pasteboard of its own: the user's clipboard is not touched.
    #[test]
    fn a_write_lands_only_when_nothing_wrote_since_the_count_was_taken() {
        let board = NSPasteboard::pasteboardWithUniqueName();
        // SAFETY: a constant string AppKit defines.
        let kind = unsafe { NSPasteboardTypeString };
        let held = || board.stringForType(kind).map(|s| s.to_string());

        let count = board.changeCount() as f64;
        assert_eq!(write_to(&board, count, "built"), WRITTEN);
        assert_eq!(held().as_deref(), Some("built"));

        // Another writer between the count and the write.
        let count = board.changeCount() as f64;
        board.clearContents();
        board.setString_forType(&NSString::from_str("theirs"), kind);
        assert_eq!(write_to(&board, count, "late"), SUPERSEDED);
        assert_eq!(held().as_deref(), Some("theirs"));
    }

    #[test]
    fn without_a_running_app_the_system_clipboard_is_left_alone() {
        assert_eq!(system::write(0.0, "text"), UNAVAILABLE);
    }
}
