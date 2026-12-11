//! Quick Open's fuzzy ranking (cmd+P): scoring the open folder's file paths
//! while the user types. The paths stay here between keystrokes, and nucleo
//! scores them off the engine thread; TSX receives only the best matches and
//! their matched characters to draw.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use nsh_core::prelude::*;
use nucleo_matcher::pattern::{AtomKind, CaseMatching, Normalization};
use nucleo_matcher::{Config, Matcher, Utf32Str};

/// A path that matched, with its score and matched character positions.
#[derive(Clone, Debug, JsObject)]
pub struct RankedPath {
    /// The path, as the caller gave it.
    pub path: String,
    /// Higher is better.
    pub score: f64,
    /// The matched character positions, in UTF-16 units, in order.
    pub positions: Vec<u32>,
}

/// The paths Quick Open ranks.
#[module]
pub struct QuickOpen;

#[module]
impl QuickOpen {
    /// Keeps `paths` under `id`, for `rank` calls with it.
    pub fn begin(id: String, paths: Vec<String>) {
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, paths);
    }

    /// The best `limit` of `id`'s paths for `query`, best first. The query's
    /// characters must appear in order in a path, ignoring case.
    pub fn rank(id: String, query: String, limit: u32) -> Later<Vec<RankedPath>> {
        Later::new(async move {
            blocking(move || rank(&id, &query, limit as usize))
                .await
                .map_err(|e| e.to_string())
        })
    }

    /// Forgets `id`'s paths.
    pub fn finish(id: String) {
        sessions()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
    }
}

fn sessions() -> &'static Mutex<HashMap<String, Vec<String>>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Vec<String>>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn rank(id: &str, query: &str, limit: usize) -> Vec<RankedPath> {
    if query.is_empty() || limit == 0 {
        return Vec::new();
    }
    let sessions = sessions().lock().unwrap_or_else(|e| e.into_inner());
    let Some(paths) = sessions.get(id) else {
        return Vec::new();
    };
    if paths.is_empty() {
        return Vec::new();
    }
    let pattern = nucleo_matcher::pattern::Pattern::new(
        query,
        CaseMatching::Ignore,
        Normalization::Smart,
        AtomKind::Fuzzy,
    );
    // Scoring is independent per path: a broad query over 100,000 paths uses
    // the machine's cores, so one keystroke stays well inside its budget.
    let threads = if paths.len() < 5_000 {
        1
    } else {
        std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1)
            .min(8)
    };
    let chunk = paths.len().div_ceil(threads.max(1));
    let mut parts: Vec<Vec<(u32, &str)>> = Vec::new();
    std::thread::scope(|scope| {
        let handles: Vec<_> = paths
            .chunks(chunk)
            .map(|slice| {
                let pattern = &pattern;
                scope.spawn(move || {
                    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
                    let mut buf = Vec::new();
                    let mut found = Vec::new();
                    for path in slice {
                        if let Some(score) =
                            pattern.score(Utf32Str::new(path, &mut buf), &mut matcher)
                        {
                            found.push((score, path.as_str()));
                        }
                    }
                    found
                })
            })
            .collect();
        for handle in handles {
            if let Ok(found) = handle.join() {
                parts.push(found);
            }
        }
    });
    let mut matches: Vec<(u32, &str)> = parts.into_iter().flatten().collect();
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut buf = Vec::new();
    // Nucleo's scores first; a shorter path, then the path itself, keeps equal
    // scores stable and independent of the order git listed the files in.
    // Only the best `limit` are ordered: a one-letter query matches almost
    // every path, and sorting all of them is what very short queries pay for.
    let order = |a: &(u32, &str), b: &(u32, &str)| {
        b.0.cmp(&a.0)
            .then(a.1.len().cmp(&b.1.len()))
            .then_with(|| a.1.cmp(b.1))
    };
    if matches.len() > limit {
        matches.select_nth_unstable_by(limit - 1, order);
        matches.truncate(limit);
    }
    matches.sort_unstable_by(order);
    matches
        .into_iter()
        .map(|(score, path)| {
            let mut indices = Vec::new();
            let _ = pattern.indices(Utf32Str::new(path, &mut buf), &mut matcher, &mut indices);
            indices.sort_unstable();
            indices.dedup();
            let mut positions = Vec::with_capacity(indices.len());
            let mut chars = path.chars();
            let mut at = 0usize;
            let mut units = 0u32;
            for index in indices {
                while at < index as usize {
                    if let Some(c) = chars.next() {
                        units += c.len_utf16() as u32;
                        at += 1;
                    } else {
                        break;
                    }
                }
                positions.push(units);
            }
            RankedPath {
                path: path.to_owned(),
                score: f64::from(score),
                positions,
            }
        })
        .collect()
}
