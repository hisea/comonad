//! The fonts the system has, for the font settings: the list the code font's
//! suggestions come from, and whether a family the user typed exists. nsh
//! 0.9.0 gives TSX no way to ask the platform, and a missing family must be
//! shown as a quiet note rather than silently becoming another font.
//!
//! The scan runs here, off the engine thread, once per process: a few hundred
//! faces are read, not written.

use std::sync::OnceLock;

use nsh_core::prelude::*;

/// What the system has: every family, and the families with a monospaced face.
#[derive(Clone, Debug, JsObject)]
pub struct FontList {
    /// Every font family, sorted by name, ignoring case.
    pub families: Vec<String>,
    /// The families with a monospaced face, sorted by name, ignoring case.
    pub monospace: Vec<String>,
}

/// The system's fonts.
#[module]
pub struct Fonts;

#[module]
impl Fonts {
    /// Every family the system has, and the monospaced ones. Resolves once the
    /// fonts have been scanned; later calls reuse the scan.
    pub fn list() -> Later<FontList> {
        Later::new(async move { blocking(installed).await.map_err(|e| e.to_string()) })
    }

    /// Whether `family` is a family the system has. Generic CSS families
    /// (`system-ui`, `monospace`, `serif`, ...) count as installed; an empty
    /// name means the platform's own default and counts too.
    pub fn has(family: String) -> Later<bool> {
        Later::new(async move {
            blocking(move || has(&family))
                .await
                .map_err(|e| e.to_string())
        })
    }
}

fn installed() -> FontList {
    static INSTALLED: OnceLock<FontList> = OnceLock::new();
    INSTALLED.get_or_init(scan).clone()
}

fn scan() -> FontList {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();

    let mut families = std::collections::BTreeMap::new();
    let mut monospace = std::collections::BTreeSet::new();
    for face in db.faces() {
        let Some((name, _)) = face.families.first() else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() {
            continue;
        }
        families
            .entry(name.to_lowercase())
            .or_insert_with(|| name.to_owned());
        if face.monospaced {
            monospace.insert(name.to_lowercase());
        }
    }
    let monospace = monospace
        .into_iter()
        .filter_map(|lower| families.get(&lower).cloned())
        .collect();
    FontList {
        families: families.into_values().collect(),
        monospace,
    }
}

fn has(family: &str) -> bool {
    let name = family.trim().trim_matches(|c| c == '\'' || c == '"').trim();
    if name.is_empty() {
        return true;
    }
    if matches!(
        name.to_ascii_lowercase().as_str(),
        "system" | "system-ui" | "monospace" | "serif" | "sans-serif" | "cursive" | "fantasy"
    ) {
        return true;
    }
    // A CSS list is installed when its first family is (the platform falls
    // back along the rest itself).
    let first = name
        .split(',')
        .next()
        .unwrap_or(name)
        .trim()
        .trim_matches(|c| c == '\'' || c == '"');
    installed()
        .families
        .iter()
        .any(|known| known.eq_ignore_ascii_case(first))
}
