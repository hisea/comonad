//! Timing for the crate's tests, the Rust side of `src/testing/testing.ts`
//! (README.md, "Writing tests"). A budget is a product requirement, stated for
//! a quiet machine: `COMONAD_PERF_STRICT=1` holds the code to it exactly, and
//! by default the limit is twice the budget, since other work on the machine
//! slows the code under test too.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Cargo runs a crate's tests side by side; the timed ones take turns.
pub(crate) fn alone() -> MutexGuard<'static, ()> {
    static TIMING: Mutex<()> = Mutex::new(());
    TIMING.lock().unwrap_or_else(|e| e.into_inner())
}

fn headroom() -> u32 {
    match std::env::var("COMONAD_PERF_STRICT") {
        Ok(value) if value == "1" => 1,
        _ => 2,
    }
}

/// Fails unless `took` is within `budget` (times the headroom), and says both.
#[track_caller]
pub(crate) fn expect_within_budget(label: &str, took: Duration, budget: Duration) {
    let limit = budget * headroom();
    println!("{label}: {took:?} (budget {budget:?}, limit {limit:?})");
    assert!(took < limit, "{label}: {took:?} (budget {budget:?}, limit {limit:?})");
}

/// How long `run` takes, and what it returns.
pub(crate) fn timed<T>(run: impl FnOnce() -> T) -> (Duration, T) {
    let started = Instant::now();
    let result = run();
    (started.elapsed(), result)
}

/// The median of `samples`, which must not be empty.
pub(crate) fn median(samples: &[Duration]) -> Duration {
    let mut sorted = samples.to_vec();
    sorted.sort();
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[middle]
    } else {
        (sorted[middle - 1] + sorted[middle]) / 2
    }
}

/// The median of `runs` timed runs of `run`, after one untimed one, and what
/// the last one returned.
pub(crate) fn median_of<T>(runs: usize, mut run: impl FnMut() -> T) -> (Duration, T) {
    run();
    let mut samples = Vec::with_capacity(runs);
    let mut last = None;
    for _ in 0..runs {
        let (took, result) = timed(&mut run);
        samples.push(took);
        last = Some(result);
    }
    (median(&samples), last.expect("at least one run"))
}

/// The fastest of `runs` timed runs of `run`, after one untimed one, and what
/// that run returned: the one that shows the code's own cost.
pub(crate) fn best_of<T>(runs: usize, mut run: impl FnMut() -> T) -> (Duration, T) {
    run();
    (0..runs)
        .map(|_| timed(&mut run))
        .min_by_key(|(took, _)| *took)
        .expect("at least one run")
}

/// Whether `condition` came to hold: what a test waits for instead of sleeping.
/// The limit only bounds a real failure.
pub(crate) fn wait_until(mut condition: impl FnMut() -> bool) -> bool {
    let started = Instant::now();
    loop {
        if condition() {
            return true;
        }
        if started.elapsed() > Duration::from_secs(30) {
            return false;
        }
        elapse(Duration::from_millis(2));
    }
}

/// Lets `time` pass, where time itself is what a test needs, such as the pause
/// between two keystrokes.
pub(crate) fn elapse(time: Duration) {
    std::thread::sleep(time);
}
