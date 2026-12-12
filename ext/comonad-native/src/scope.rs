//! The annotation scope of a folder: the repository and branch its annotations
//! belong to. One set per repository and branch, or per commit on a detached
//! HEAD; a folder outside a repository keeps a set of its own.
//!
//! The app (`src/annotations/scope.ts`) and `comonad-mcp` both resolve a folder
//! here, so they agree on which set an annotation belongs to. The key is what
//! names the store file.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use nsh_core::prelude::*;

/// Where a folder's annotations belong: one repository and branch, or the
/// folder itself outside a repository.
#[derive(Clone, Debug, JsObject)]
pub struct Scope {
    /// `ok`, `not-repo` or `error`.
    pub state: String,
    /// Why there is no repository, when there is none or it could not be read.
    pub message: String,
    /// `repo` or `folder`.
    pub kind: String,
    /// The repository's common git directory, absolute; empty outside one.
    pub repo: String,
    /// The folder asked about, without a trailing separator.
    pub folder: String,
    /// The worktree root the folder is in; the folder itself outside a repo.
    pub root: String,
    /// The branch checked out; `null` on a detached HEAD.
    pub branch: Option<String>,
    pub detached: bool,
    /// The commit HEAD points at; empty in an empty repository.
    pub commit: String,
    pub short: String,
}

impl Scope {
    /// Whether this is a repository's scope (not a plain folder's).
    pub fn is_repo(&self) -> bool {
        self.kind == "repo"
    }
}

/// The store file's key for `scope`: what tells two sets apart. Folders
/// outside a repository keep their path as the key, as their store files
/// always did.
pub fn key(scope: &Scope) -> String {
    if !scope.is_repo() {
        return scope.folder.clone();
    }
    match &scope.branch {
        Some(branch) => format!("repo:{}#branch:{branch}", scope.repo),
        None => format!("repo:{}#commit:{}", scope.repo, scope.commit),
    }
}

/// The words the app shows for `scope`: the branch, `detached at <short>`, or
/// the folder's name outside a repository.
pub fn label(scope: &Scope) -> String {
    if !scope.is_repo() {
        return scope.folder.clone();
    }
    match &scope.branch {
        Some(branch) => branch.clone(),
        None => format!("detached at {}", scope.short),
    }
}

/// Resolves the annotation scope of the folder at `folder`.
pub fn resolve(folder: &str) -> Result<Scope, String> {
    let folder = clean(folder);
    let top = run(&folder, &["rev-parse", "--show-toplevel"]);
    let out = match top {
        Ok(out) => out,
        Err(e) => return Err(e),
    };
    if !out.status.success() {
        let message = first_error(&out.stderr, "git rev-parse failed");
        return Ok(Scope {
            state: if not_repo(&message) { "not-repo" } else { "error" }.into(),
            message,
            kind: "folder".into(),
            repo: String::new(),
            folder: folder.clone(),
            root: folder,
            branch: None,
            detached: false,
            commit: String::new(),
            short: String::new(),
        });
    }
    let root = clean(&text(&out.stdout));
    let common = run(&folder, &["rev-parse", "--git-common-dir"])?;
    if !common.status.success() {
        let message = first_error(&common.stderr, "git rev-parse --git-common-dir failed");
        return Ok(Scope {
            state: "error".into(),
            message,
            kind: "folder".into(),
            repo: String::new(),
            folder: root.clone(),
            root,
            branch: None,
            detached: false,
            commit: String::new(),
            short: String::new(),
        });
    }
    let common = PathBuf::from(text(&common.stdout));
    // A relative answer is relative to where git ran, not to the worktree's root.
    let common = if common.is_absolute() { common } else { Path::new(&folder).join(common) };
    // A symlinked path and its target are one repository.
    let repo = std::fs::canonicalize(&common)
        .unwrap_or(common)
        .to_string_lossy()
        .into_owned();
    let branch = run(&folder, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| text(&o.stdout))
        .filter(|b| !b.is_empty());
    let commit = run(&folder, &["rev-parse", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| text(&o.stdout))
        .unwrap_or_default();
    let short = if commit.is_empty() {
        String::new()
    } else {
        run(&folder, &["rev-parse", "--short", "HEAD"])
            .ok()
            .filter(|o| o.status.success())
            .map(|o| text(&o.stdout))
            .unwrap_or_else(|| commit.chars().take(8).collect())
    };
    Ok(Scope {
        state: "ok".into(),
        message: String::new(),
        kind: "repo".into(),
        repo,
        folder,
        root,
        detached: branch.is_none(),
        branch,
        commit,
        short,
    })
}

fn clean(path: &str) -> String {
    let mut end = path.len();
    while end > 1 && matches!(path.as_bytes()[end - 1], b'/' | b'\\') {
        end -= 1;
    }
    path[..end].to_owned()
}

fn run(folder: &str, args: &[&str]) -> Result<std::process::Output, String> {
    Command::new("git")
        .arg("--no-optional-locks")
        .arg("-C")
        .arg(folder)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Cannot run git: {e}"))
}

fn text(out: &[u8]) -> String {
    String::from_utf8_lossy(out).trim_end_matches('\n').to_owned()
}

fn first_error(stderr: &[u8], fallback: &str) -> String {
    let text = String::from_utf8_lossy(stderr);
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or(fallback);
    line.trim_start_matches("fatal: ")
        .trim_start_matches("error: ")
        .to_owned()
}

fn not_repo(message: &str) -> bool {
    message.to_ascii_lowercase().contains("not a git repository")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("comonad-scope-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn git(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap()
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn a_folder_outside_a_repository_is_its_own_scope() {
        let dir = temp("plain");
        let scope = resolve(dir.to_str().unwrap()).unwrap();
        assert_eq!(scope.kind, "folder");
        assert_eq!(scope.folder, clean(dir.to_str().unwrap()));
        assert_eq!(key(&scope), scope.folder);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_inside_a_repository_has_the_repository_of_its_root() {
        let dir = temp("nested");
        git(&dir, &["init", "-q", "-b", "main"]);
        let nested = dir.join("a/b");
        std::fs::create_dir_all(&nested).unwrap();
        let root = resolve(dir.to_str().unwrap()).unwrap();
        let inside = resolve(nested.to_str().unwrap()).unwrap();
        assert_eq!(inside.repo, root.repo);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn branches_of_one_repository_share_the_repo_but_not_the_key() {
        let dir = temp("branches");
        git(&dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&dir, &["add", "."]);
        git(&dir, &["commit", "-q", "-m", "one"]);
        let on_main = resolve(dir.to_str().unwrap()).unwrap();
        assert_eq!(on_main.kind, "repo");
        assert_eq!(on_main.branch.as_deref(), Some("main"));

        git(&dir, &["checkout", "-q", "-b", "other"]);
        let on_other = resolve(dir.to_str().unwrap()).unwrap();
        assert_eq!(on_other.repo, on_main.repo);
        assert_ne!(key(&on_main), key(&on_other));

        // Detached: the commit names the set, not a branch.
        let sha = on_other.commit.clone();
        git(&dir, &["checkout", "-q", &sha]);
        let detached = resolve(dir.to_str().unwrap()).unwrap();
        assert!(detached.detached);
        assert_eq!(detached.branch, None);
        assert!(key(&detached).contains(&sha));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
