//! The MCP server: JSON-RPC 2.0 over stdio, one message per line, with the
//! tools a coding agent uses to fetch the annotations of a folder and say
//! which it handled. It reads the files the annotations are on, never writes
//! them, and writes only the annotation store.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, Write};
use std::path::{Component, Path, PathBuf};

use super::anchor::{Annotation, Kind, anchored, line_starts};
use super::export::export_markdown;
use super::json::{self, Json};
use super::store::{StoreDir, StoreError};
use crate::scope::{self, Scope};

/// The protocol versions the server speaks, newest first.
const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
/// The most bytes of a file read to find annotations in it, as the app reads.
const READ_LIMIT: u64 = 64 * 1024 * 1024;
const MAX_REPLY: usize = 2000;

const INSTRUCTIONS: &str = "Comonad is a code browser in which a person reviews code and leaves annotations on it: \
comments on lines, and suggested deletions, insertions and replacements. The annotations are stored outside the \
files, one set per repository and branch. A folder is resolved to the branch checked out there (or the commit on \
a detached HEAD), and only that branch's annotations are listed: other branches' annotations stay with their branches. \
Fetch the pending ones of the folder you work in with list_annotations, address each in the code, then call \
mark_handled with its id and a one-line reply saying what you did. Paths are relative to the folder.";

const TOOLS: &str = r#"[
  {
    "name": "list_folders",
    "description": "List the folders that have Comonad annotations, with the branch and commit each set belongs to and how many are pending (not handled yet) and how many are handled. Annotations are kept per repository and branch: a folder is listed for the branch checked out there. Use it to find the folder to pass to the other tools when you are not sure which one it is.",
    "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
    "annotations": { "readOnlyHint": true }
  },
  {
    "name": "list_annotations",
    "description": "List the review annotations of a folder: the annotations of the branch checked out in that folder (or of the commit, on a detached HEAD). Annotations of other branches are not listed, even though they belong to the same repository. Each has an id, a kind (comment, deletion or insertion; a comment with an 'intent' is a question, or a change request with 'change'), the file (relative to the folder), the lines it is on now (1-based, inclusive), the quoted code, and the comment's body or the suggestion (delete the quoted code, insert text, or replace the quoted code with text). A comment with 'removed' true is on code a change removed: its quote is that code, no longer in the file, and its lines are the place where it was; 'base' is what the change was measured against (HEAD, a branch or a commit). 'stale' is true when the quoted code is no longer in the file; such an annotation has no lines: find where it applies now, if anywhere. 'text' is the same list as Markdown, numbered as 'number' says, naming the branch and commit at the top. Pending annotations listed here are marked as sent to the agent in Comonad. After handling one, call mark_handled with its id.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "folder": { "type": "string", "description": "Absolute path of the folder (the repository or project you work in); its current branch chooses the annotation set." },
        "file": { "type": "string", "description": "Only the annotations of this file, relative to the folder (e.g. src/main.rs)." },
        "status": { "type": "string", "enum": ["pending", "handled", "all"], "default": "pending", "description": "pending: not handled yet (the default); handled: marked handled; all: both." }
      },
      "required": ["folder"],
      "additionalProperties": false
    }
  },
  {
    "name": "get_annotation",
    "description": "Get one annotation of a folder by its id, with the same fields as list_annotations and its own Markdown 'text'.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "folder": { "type": "string", "description": "Absolute path of the folder the annotation belongs to; its current branch chooses the annotation set." },
        "id": { "type": "string", "description": "The annotation's id, as list_annotations gave it." }
      },
      "required": ["folder", "id"],
      "additionalProperties": false
    }
  },
  {
    "name": "mark_handled",
    "description": "Mark an annotation as handled once you have addressed it in the code (or decided not to), with a short reply the reviewer reads in Comonad: what you changed, or why you changed nothing. It no longer appears among the pending annotations.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "folder": { "type": "string", "description": "Absolute path of the folder the annotation belongs to." },
        "id": { "type": "string", "description": "The annotation's id, as list_annotations gave it." },
        "reply": { "type": "string", "description": "One or two sentences for the reviewer, e.g. 'Renamed config to settings in main.rs.'" }
      },
      "required": ["folder", "id", "reply"],
      "additionalProperties": false
    }
  },
  {
    "name": "reopen",
    "description": "Make a handled annotation pending again (for example, one marked handled by mistake). Its reply is removed.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "folder": { "type": "string", "description": "Absolute path of the folder the annotation belongs to." },
        "id": { "type": "string", "description": "The annotation's id." }
      },
      "required": ["folder", "id"],
      "additionalProperties": false
    }
  }
]"#;

/// The tools, as `tools/list` gives them.
pub fn tools() -> Json {
    json::parse(TOOLS).expect("the tool list is JSON")
}

/// A tool's failure, said to the agent.
#[derive(Debug)]
pub struct ToolError(pub String);

impl From<StoreError> for ToolError {
    fn from(e: StoreError) -> Self {
        ToolError(e.0)
    }
}

type ToolResult = Result<Json, ToolError>;

pub struct Server {
    pub store: StoreDir,
}

impl Server {
    pub fn new(data_dir: &Path) -> Server {
        Server { store: StoreDir::in_data_dir(data_dir) }
    }

    /// Runs tool `name` with `args`.
    pub fn call(&self, name: &str, args: &Json) -> ToolResult {
        if !args.is_object() {
            return Err(ToolError("the arguments must be an object".into()));
        }
        match name {
            "list_folders" => Ok(self.list_folders()),
            "list_annotations" => self.list_annotations(args),
            "get_annotation" => self.get_annotation(args),
            "mark_handled" => self.mark_handled(args),
            "reopen" => self.reopen(args),
            _ => Err(ToolError(format!("unknown tool {name}"))),
        }
    }

    fn list_folders(&self) -> Json {
        let folders = self
            .store
            .all()
            .into_iter()
            .filter_map(|s| {
                let list = s.annotations();
                let handled = list.iter().filter(|a| a.status == "resolved").count();
                (!list.is_empty()).then(|| {
                    Json::obj(vec![
                        ("folder", Json::str(&s.scope.folder)),
                        ("branch", s.scope.branch.as_ref().map_or(Json::Null, |b| Json::str(b))),
                        ("commit", Json::str(&s.scope.short)),
                        ("pending", Json::int((list.len() - handled) as i64)),
                        ("handled", Json::int(handled as i64)),
                    ])
                })
            })
            .collect();
        Json::obj(vec![("folders", Json::Arr(folders))])
    }

    fn list_annotations(&self, args: &Json) -> ToolResult {
        let scope = self.scope(args)?;
        let folder = scope.folder.clone();
        let file = match args.get("file") {
            None | Some(Json::Null) => None,
            Some(v) => Some(relative_path(v)?),
        };
        let status = match args.get("status") {
            None | Some(Json::Null) => "pending".to_string(),
            Some(v) => v.as_string().filter(|s| ["pending", "handled", "all"].contains(&s.as_str())).ok_or_else(|| {
                ToolError("status must be \"pending\", \"handled\" or \"all\"".into())
            })?,
        };
        let all = match self.store.read(&scope)? {
            Some(store) => store.annotations(),
            None => Vec::new(),
        };
        let chosen: Vec<Annotation> = all
            .into_iter()
            .filter(|a| file.as_ref().is_none_or(|f| a.path == *f))
            .filter(|a| match status.as_str() {
                "pending" => a.status != "resolved",
                "handled" => a.status == "resolved",
                _ => true,
            })
            .collect();
        let (items, text) = self.present(&scope, chosen, true)?;
        Ok(Json::obj(vec![
            ("folder", Json::str(&folder)),
            ("branch", scope.branch.as_ref().map_or(Json::Null, |b| Json::str(b))),
            ("commit", Json::str(&scope.short)),
            ("status", Json::str(&status)),
            ("count", Json::int(items.len() as i64)),
            ("annotations", Json::Arr(items)),
            ("text", Json::str(&text)),
        ]))
    }

    fn get_annotation(&self, args: &Json) -> ToolResult {
        let scope = self.scope(args)?;
        let id = string_arg(args, "id")?;
        let a = self.find(&scope, &id)?;
        let (mut items, text) = self.present(&scope, vec![a], false)?;
        let mut item = items.remove(0);
        item.set("text", Json::str(&text));
        Ok(item)
    }

    fn mark_handled(&self, args: &Json) -> ToolResult {
        let scope = self.scope(args)?;
        let id = string_arg(args, "id")?;
        let reply = string_arg(args, "reply")?.trim().to_string();
        if reply.is_empty() {
            return Err(ToolError("reply must say what you did, in a sentence or two".into()));
        }
        if reply.chars().count() > MAX_REPLY {
            return Err(ToolError(format!("reply is too long: keep it under {MAX_REPLY} characters")));
        }
        self.change(&scope, &id, |a| {
            a.set("status", Json::str("resolved"));
            a.set("reply", Json::str(&reply));
        })
    }

    fn reopen(&self, args: &Json) -> ToolResult {
        let scope = self.scope(args)?;
        let id = string_arg(args, "id")?;
        self.change(&scope, &id, |a| {
            a.set("status", Json::str("pending"));
            a.remove("reply");
        })
    }

    /// Changes the stored annotation `id` of `scope` with `f`, and gives it as it is then.
    fn change(&self, scope: &Scope, id: &str, f: impl FnOnce(&mut Json)) -> ToolResult {
        self.find(scope, id)?;
        self.store.update(scope, |store| {
            let a = store
                .annotation_mut(id)
                .ok_or_else(|| StoreError(format!("no annotation {id} in {}", scope.folder)))?;
            let before = a.clone();
            f(a);
            let changed = *a != before;
            Ok(((), changed))
        })?;
        let a = self.find(scope, id)?;
        let (mut items, _) = self.present(scope, vec![a], false)?;
        Ok(items.remove(0))
    }

    /// The annotation `id` of `scope`; refuses one of another set.
    fn find(&self, scope: &Scope, id: &str) -> Result<Annotation, ToolError> {
        if let Some(store) = self.store.read(scope)? {
            if let Some(a) = store.annotations().into_iter().find(|a| a.id == id) {
                return Ok(a);
            }
        }
        if self
            .store
            .all()
            .iter()
            .any(|s| !super::store::same_scope(&s.scope, scope) && s.annotations().iter().any(|a| a.id == id))
        {
            return Err(ToolError(format!(
                "annotation {id} belongs to another folder or branch, not the one checked out in {}",
                scope.folder
            )));
        }
        Err(ToolError(format!(
            "{} has no annotation {id} in the current branch; list_annotations gives the ids",
            scope.folder
        )))
    }

    /// The annotation scope of the folder argument.
    fn scope(&self, args: &Json) -> Result<Scope, ToolError> {
        let folder = self.folder(args)?;
        scope::resolve(&folder).map_err(ToolError)
    }

    /// The folder argument, as the app names the folder: an absolute path,
    /// without `.`, `..` or a trailing separator, or a path that resolves to
    /// a folder the store knows by another path.
    fn folder(&self, args: &Json) -> Result<String, ToolError> {
        let given = string_arg(args, "folder")?;
        let path = Path::new(&given);
        if !path.is_absolute() {
            return Err(ToolError(format!("folder must be an absolute path, not {given:?}")));
        }
        let normal = normalize(path).to_string_lossy().into_owned();
        // A path to it through a symbolic link, or with another case on a file
        // system that ignores case: the folder the store knows.
        if let Ok(real) = std::fs::canonicalize(path) {
            for s in self.store.all() {
                let known = std::iter::once(&s.scope.folder)
                    .chain(std::iter::once(&s.scope.root))
                    .chain(s.worktrees.iter());
                if known.into_iter().any(|p| std::fs::canonicalize(p).is_ok_and(|r| r == real)) {
                    return Ok(s.scope.folder);
                }
            }
        }
        Ok(normal)
    }

    /// `annotations` as the agent gets them, found in their files as they are
    /// now, and their Markdown text; with `mark_sent`, the pending ones are
    /// marked sent, as the app's "Copy for agent" marks those it copies.
    fn present(
        &self,
        scope: &Scope,
        annotations: Vec<Annotation>,
        mark_sent: bool,
    ) -> Result<(Vec<Json>, String), ToolError> {
        let folder = scope.folder.as_str();
        let mut texts: HashMap<String, Option<(Vec<u16>, Vec<usize>)>> = HashMap::new();
        let mut stale = HashSet::new();
        let mut found = Vec::with_capacity(annotations.len());
        for a in annotations {
            let text = texts.entry(a.path.clone()).or_insert_with(|| {
                read_text(&Path::new(folder).join(&a.path)).map(|t| {
                    let starts = line_starts(&t);
                    (t, starts)
                })
            });
            match text.as_ref().and_then(|(t, starts)| anchored(&a, t, starts)) {
                Some(now) => found.push(now),
                None => {
                    stale.insert(a.id.clone());
                    found.push(a);
                }
            }
        }
        let (text, numbers) = export_markdown(&found, &stale, Some(scope));
        let items = found.iter().zip(numbers).map(|(a, n)| describe(a, n, stale.contains(&a.id))).collect();

        let newly_sent: HashSet<String> =
            found.iter().filter(|a| mark_sent && a.status == "pending").map(|a| a.id.clone()).collect();
        if !newly_sent.is_empty() {
            self.store.update(scope, |store| {
                let mut changed = false;
                for id in &newly_sent {
                    if let Some(a) = store.annotation_mut(id) {
                        // Only if still pending: the app may have changed it meanwhile.
                        if a.get("status").and_then(Json::as_string).as_deref() == Some("pending") {
                            a.set("status", Json::str("sent"));
                            a.set("sentAt", Json::str(&now_iso()));
                            changed = true;
                        }
                    }
                }
                Ok(((), changed))
            })?;
        }
        Ok((items, text))
    }
}

/// An annotation as the agent gets it.
fn describe(a: &Annotation, number: usize, stale: bool) -> Json {
    let s = |u: &[u16]| Json::Str(u.to_vec());
    let lines = if stale {
        Json::Null
    } else {
        let first = a.range.start.line + 1;
        let ends_at_line_start = a.range.end.column == 0 && a.range.end.line > a.range.start.line;
        let last = a.range.end.line + if ends_at_line_start { 0 } else { 1 };
        Json::obj(vec![("start", Json::int(first as i64)), ("end", Json::int(last.max(first) as i64))])
    };
    let mut pairs = vec![
        ("id", Json::str(&a.id)),
        ("number", Json::int(number as i64)),
        (
            "kind",
            Json::str(match a.kind {
                Kind::Comment => "comment",
                Kind::Deletion => "deletion",
                Kind::Insertion => "insertion",
            }),
        ),
        ("file", Json::str(&a.path)),
        ("lines", lines),
        ("stale", Json::Bool(stale)),
        ("status", Json::str(if a.status == "resolved" { "handled" } else { "pending" })),
        ("quote", s(&a.quote)),
    ];
    match a.kind {
        Kind::Comment => pairs.push(("body", s(&a.text))),
        Kind::Deletion => pairs.push(("suggestion", Json::obj(vec![("action", Json::str("delete"))]))),
        Kind::Insertion => {
            let action = if a.quote.is_empty() { "insert" } else { "replace" };
            pairs.push(("suggestion", Json::obj(vec![("action", Json::str(action)), ("text", s(&a.text))])));
        }
    }
    if let Some(note) = a.note.as_ref().filter(|n| !n.is_empty()) {
        pairs.push(("body", s(note)));
    }
    if let Some(intent) = &a.intent {
        pairs.push(("intent", Json::str(intent)));
    }
    if a.removed {
        // The quote is code the change removed; `lines` is the place where it was.
        pairs.push(("removed", Json::Bool(true)));
    }
    if let Some(base) = &a.base {
        pairs.push(("base", Json::str(base)));
    }
    if let Some(branch) = &a.branch {
        pairs.push(("branch", Json::str(branch)));
    }
    if let Some(commit) = &a.commit {
        pairs.push(("commit", Json::str(commit)));
    }
    if let Some(reply) = &a.reply {
        pairs.push(("reply", Json::str(reply)));
    }
    pairs.push(("createdAt", Json::str(&a.created_at)));
    Json::obj(pairs)
}

fn string_arg(args: &Json, key: &str) -> Result<String, ToolError> {
    args.get(key).and_then(Json::as_string).ok_or_else(|| ToolError(format!("{key} must be a string")))
}

/// A file argument as the store names files: relative to the folder, with "/".
fn relative_path(v: &Json) -> Result<String, ToolError> {
    let given = v.as_string().ok_or_else(|| ToolError("file must be a string".into()))?;
    let p = given.replace('\\', "/");
    let p = p.trim_start_matches("./");
    let absolute = p.starts_with('/') || Path::new(&given).is_absolute() || p.get(1..2) == Some(":");
    if absolute {
        return Err(ToolError(format!("file must be relative to the folder, not {given:?}")));
    }
    let parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
    if parts.is_empty() || parts.contains(&"..") {
        return Err(ToolError(format!("file must be a path inside the folder, not {given:?}")));
    }
    Ok(parts.join("/"))
}

/// `path` without `.`, `..` and trailing separators, as `path.resolve` gives it.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// A file's text, as the app reads it: `None` when it is missing, too large,
/// or not UTF-8 text (a NUL byte, or invalid UTF-8).
fn read_text(file: &Path) -> Option<Vec<u16>> {
    if std::fs::metadata(file).ok()?.len() > READ_LIMIT {
        return None;
    }
    let bytes = std::fs::read(file).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;
    // TextDecoder drops a byte order mark at the start.
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    Some(text.encode_utf16().collect())
}

/// Answers one JSON-RPC message; `None` for a notification.
pub fn handle(server: &Server, line: &str) -> Option<Json> {
    let error = |id: Json, code: i64, message: &str| {
        Some(Json::obj(vec![
            ("jsonrpc", Json::str("2.0")),
            ("id", id),
            ("error", Json::obj(vec![("code", Json::int(code)), ("message", Json::str(message))])),
        ]))
    };
    let msg = match json::parse(line) {
        Ok(m) => m,
        Err(e) => return error(Json::Null, -32700, &format!("parse error: {e}")),
    };
    let Some(method) = msg.get("method").and_then(Json::as_string) else {
        // A response, or something else that is not a request: nothing to answer.
        return match msg.get("id") {
            Some(id) if msg.get("result").is_none() && msg.get("error").is_none() => {
                error(id.clone(), -32600, "invalid request")
            }
            _ => None,
        };
    };
    let id = msg.get("id").cloned()?;
    let params = msg.get("params").cloned().unwrap_or(Json::Obj(Vec::new()));
    let result = match method.as_str() {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Json::as_string).unwrap_or_default();
            let version = PROTOCOL_VERSIONS.iter().find(|v| **v == asked).unwrap_or(&PROTOCOL_VERSIONS[0]);
            Json::obj(vec![
                ("protocolVersion", Json::str(version)),
                ("capabilities", Json::obj(vec![("tools", Json::obj(vec![("listChanged", Json::Bool(false))]))])),
                (
                    "serverInfo",
                    Json::obj(vec![("name", Json::str("comonad")), ("version", Json::str(env!("CARGO_PKG_VERSION")))]),
                ),
                ("instructions", Json::str(INSTRUCTIONS)),
            ])
        }
        "ping" => Json::Obj(Vec::new()),
        "tools/list" => Json::obj(vec![("tools", tools())]),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Json::as_string) else {
                return error(id, -32602, "tools/call needs a tool name");
            };
            if !tools().as_array().unwrap().iter().any(|t| t.get("name").and_then(Json::as_string).as_deref() == Some(&name)) {
                return error(id, -32602, &format!("unknown tool {name}"));
            }
            let args = params.get("arguments").cloned().unwrap_or(Json::Obj(Vec::new()));
            match server.call(&name, &args) {
                Ok(value) => Json::obj(vec![
                    ("content", Json::Arr(vec![text_content(&value.pretty())])),
                    ("structuredContent", value),
                    ("isError", Json::Bool(false)),
                ]),
                Err(ToolError(message)) => Json::obj(vec![
                    ("content", Json::Arr(vec![text_content(&message)])),
                    ("isError", Json::Bool(true)),
                ]),
            }
        }
        _ => return error(id, -32601, &format!("unknown method {method}")),
    };
    Some(Json::obj(vec![("jsonrpc", Json::str("2.0")), ("id", id), ("result", result)]))
}

fn text_content(text: &str) -> Json {
    Json::obj(vec![("type", Json::str("text")), ("text", Json::str(text))])
}

/// Serves `input` until it ends, answering on `output`.
pub fn serve(server: &Server, input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        if let Some(answer) = handle(server, &line) {
            writeln!(output, "{}", answer.compact())?;
            output.flush()?;
        }
    }
    Ok(())
}

/// The time now as the app writes it: ISO 8601 in UTC, to the millisecond.
fn now_iso() -> String {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let (secs, millis) = (since.as_secs() as i64, since.subsec_millis());
    // Days since the epoch as a calendar date (Howard Hinnant's civil_from_days).
    let z = secs.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = secs.rem_euclid(86_400);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z", t / 3600, t / 60 % 60, t % 60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::store::store_file_name;
    use std::fs;

    const MAIN: &str = "fn main() {\n    let config = load();\n    println!(\"{config:?}\");\n    run(config);\n}\n";

    /// A folder with `src/main.rs`, and a data directory whose store has three annotations on it.
    struct Fixture {
        root: PathBuf,
        folder: String,
        scope: Scope,
        server: Server,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn annotation(id: &str, kind: &str, extra: &str, line: usize, quote: &str, before: &str, after: &str, status: &str) -> String {
        let s = |t: &str| Json::str(t).compact();
        format!(
            r#"{{"kind":"{kind}",{extra}"id":"{id}","path":"src/main.rs","range":{{"start":{{"line":{line},"column":4}},"end":{{"line":{line},"column":{}}}}},"quote":{},"before":{},"after":{},"createdAt":"1970-01-01T00:00:00.000Z","status":"{status}"}}"#,
            4 + quote.len(),
            s(quote),
            s(before),
            s(after)
        )
    }

    fn fixture(name: &str) -> Fixture {
        let root = std::env::temp_dir().join(format!("comonad-mcp-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder_path = root.join("project");
        fs::create_dir_all(folder_path.join("src")).unwrap();
        fs::write(folder_path.join("src/main.rs"), MAIN).unwrap();
        let folder = folder_path.to_string_lossy().into_owned();
        let watched = scope::resolve(&folder).unwrap();
        let data = root.join("data");
        let list = [
            annotation("c1", "comment", r#""text":"Name it `settings`.","#, 1, "let config", "fn main() {\n    ", " = load();\n", "pending"),
            annotation("d1", "deletion", r#""note":"Debug output.","#, 2, "println!(\"{config:?}\");", "load();\n    ", "\n    run(", "sent"),
            annotation("i1", "insertion", r#""text":"&","#, 3, "", "    run(", "config);\n}\n", "resolved"),
        ];
        let store = format!(r#"{{"version":1,"folder":{},"annotations":[{}]}}"#, Json::str(&folder).compact(), list.join(","));
        fs::create_dir_all(data.join("annotations")).unwrap();
        fs::write(data.join("annotations").join(store_file_name(&folder)), store).unwrap();
        Fixture { server: Server::new(&data), root, folder, scope: watched }
    }

    fn call(f: &Fixture, tool: &str, args: &str) -> Result<Json, String> {
        let args = json::parse(&args.replace("$F", &Json::str(&f.folder).compact())).unwrap();
        f.server.call(tool, &args).map_err(|e| e.0)
    }

    fn ids(v: &Json) -> Vec<String> {
        v.get("annotations").unwrap().as_array().unwrap().iter().map(|a| a.get("id").unwrap().as_string().unwrap()).collect()
    }

    fn stored_status(f: &Fixture, id: &str) -> (String, Option<String>) {
        let store = f.server.store.read(&f.scope).unwrap().unwrap();
        let a = store.annotations().into_iter().find(|a| a.id == id).unwrap();
        (a.status, a.reply)
    }

    #[test]
    fn list_folders_gives_the_folders_with_annotations() {
        let f = fixture("folders");
        let v = call(&f, "list_folders", "{}").unwrap();
        assert_eq!(
            v.compact(),
            format!(
                r#"{{"folders":[{{"folder":{},"branch":null,"commit":"","pending":2,"handled":1}}]}}"#,
                Json::str(&f.folder).compact()
            )
        );
    }

    #[test]
    fn list_annotations_gives_the_pending_ones_where_they_are_now_and_marks_them_sent() {
        let f = fixture("list");
        // The file changed since: two lines on top, and the deleted line is gone.
        fs::write(
            Path::new(&f.folder).join("src/main.rs"),
            "// a\n// b\nfn main() {\n    let config = load();\n    run(config);\n}\n",
        )
        .unwrap();
        let v = call(&f, "list_annotations", r#"{"folder":$F}"#).unwrap();
        assert_eq!(ids(&v), ["c1", "d1"]);
        let list = v.get("annotations").unwrap().as_array().unwrap();
        let c1 = &list[0];
        assert_eq!(c1.get("kind").unwrap().as_string().unwrap(), "comment");
        assert_eq!(c1.get("file").unwrap().as_string().unwrap(), "src/main.rs");
        assert_eq!(c1.get("lines").unwrap().compact(), r#"{"start":4,"end":4}"#);
        assert_eq!(c1.get("stale"), Some(&Json::Bool(false)));
        assert_eq!(c1.get("quote").unwrap().as_string().unwrap(), "let config");
        assert_eq!(c1.get("body").unwrap().as_string().unwrap(), "Name it `settings`.");
        assert_eq!(c1.get("number").unwrap().as_i64(), Some(1));
        let d1 = &list[1];
        assert_eq!(d1.get("stale"), Some(&Json::Bool(true)));
        assert_eq!(d1.get("lines"), Some(&Json::Null));
        assert_eq!(d1.get("suggestion").unwrap().compact(), r#"{"action":"delete"}"#);
        assert_eq!(d1.get("body").unwrap().as_string().unwrap(), "Debug output.");
        let text = v.get("text").unwrap().as_string().unwrap();
        assert!(text.starts_with("# Review notes\n\n2 notes on 1 file."), "{text}");
        assert!(text.contains("### 1. Comment on line 4\n\n```rust\nlet config\n```\n\nName it `settings`."), "{text}");
        assert!(text.contains("## Notes on code that has changed"), "{text}");
        assert!(text.contains("### 2. Suggested deletion in `src/main.rs`"), "{text}");
        // Listed: sent, as "Copy for agent" marks them; the file is untouched.
        assert_eq!(stored_status(&f, "c1").0, "sent");
        assert_eq!(fs::read_to_string(Path::new(&f.folder).join("src/main.rs")).unwrap().lines().count(), 6);
    }

    #[test]
    fn list_annotations_filters_by_status_and_file() {
        let f = fixture("filter");
        assert_eq!(ids(&call(&f, "list_annotations", r#"{"folder":$F,"status":"handled"}"#).unwrap()), ["i1"]);
        let all = call(&f, "list_annotations", r#"{"folder":$F,"status":"all","file":"./src/main.rs"}"#).unwrap();
        assert_eq!(ids(&all), ["c1", "d1", "i1"]);
        let i1 = &all.get("annotations").unwrap().as_array().unwrap()[2];
        assert_eq!(i1.get("status").unwrap().as_string().unwrap(), "handled");
        assert_eq!(i1.get("suggestion").unwrap().compact(), r#"{"action":"insert","text":"&"}"#);
        assert_eq!(ids(&call(&f, "list_annotations", r#"{"folder":$F,"file":"src/other.rs"}"#).unwrap()), Vec::<String>::new());
        // A folder given with a trailing separator and a "." is the same folder.
        let same = call(&f, "list_annotations", &format!(r#"{{"folder":{}}}"#, Json::str(&format!("{}/./", f.folder)).compact()));
        assert_eq!(ids(&same.unwrap()), ["c1", "d1"]);
        // A folder without annotations has none.
        let other = call(&f, "list_annotations", r#"{"folder":"/nowhere/at/all"}"#).unwrap();
        assert_eq!(other.get("count").unwrap().as_i64(), Some(0));
        assert_eq!(other.get("text").unwrap().as_string().unwrap(), "# Review notes\n\nNo annotations.\n");
    }

    #[test]
    fn paths_must_be_relative_and_inside_the_folder() {
        let f = fixture("paths");
        for (args, problem) in [
            (r#"{"folder":"relative/dir"}"#, "absolute"),
            (r#"{"folder":$F,"file":"/etc/passwd"}"#, "relative"),
            (r#"{"folder":$F,"file":"../x"}"#, "inside"),
            (r#"{"folder":$F,"file":"src/../../x"}"#, "inside"),
            (r#"{"folder":$F,"status":"done"}"#, "status"),
            (r#"{}"#, "folder must be a string"),
        ] {
            let e = call(&f, "list_annotations", args).unwrap_err();
            assert!(e.contains(problem), "{args}: {e}");
        }
    }

    #[test]
    fn get_annotation_gives_one_with_its_text() {
        let f = fixture("get");
        let v = call(&f, "get_annotation", r#"{"folder":$F,"id":"d1"}"#).unwrap();
        assert_eq!(v.get("lines").unwrap().compact(), r#"{"start":3,"end":3}"#);
        let text = v.get("text").unwrap().as_string().unwrap();
        assert!(text.contains("### 1. Suggested deletion, line 3"), "{text}");
        // Getting one does not mark it sent: only a listing does.
        call(&f, "get_annotation", r#"{"folder":$F,"id":"c1"}"#).unwrap();
        assert_eq!(stored_status(&f, "c1").0, "pending");
        assert!(call(&f, "get_annotation", r#"{"folder":$F,"id":"nope"}"#).unwrap_err().contains("has no annotation nope"));
    }

    #[test]
    fn mark_handled_and_reopen_change_only_the_status_and_reply() {
        let f = fixture("handle");
        let store_file = f.server.store.file(&f.scope);
        let before = fs::read_to_string(&store_file).unwrap();
        let v = call(&f, "mark_handled", r#"{"folder":$F,"id":"c1","reply":"  Renamed it.  "}"#).unwrap();
        assert_eq!(v.get("status").unwrap().as_string().unwrap(), "handled");
        assert_eq!(v.get("reply").unwrap().as_string().unwrap(), "Renamed it.");
        assert_eq!(stored_status(&f, "c1"), ("resolved".into(), Some("Renamed it.".into())));
        assert_eq!(stored_status(&f, "d1").0, "sent");
        let after = json::parse(&fs::read_to_string(&store_file).unwrap()).unwrap();
        assert_eq!(after.get("version").and_then(Json::as_i64), Some(2));
        assert_eq!(after.get("kind").and_then(Json::as_string).as_deref(), Some("folder"));
        let a = after.get("annotations").and_then(Json::as_array).unwrap();
        assert_eq!(a[0].get("status").and_then(Json::as_string).as_deref(), Some("resolved"));
        assert_eq!(a[0].get("reply").and_then(Json::as_string).as_deref(), Some("Renamed it."));
        let _ = before;

        let v = call(&f, "reopen", r#"{"folder":$F,"id":"c1"}"#).unwrap();
        assert_eq!(v.get("status").unwrap().as_string().unwrap(), "pending");
        assert!(v.get("reply").is_none());
        assert_eq!(stored_status(&f, "c1"), ("pending".into(), None));

        assert!(call(&f, "mark_handled", r#"{"folder":$F,"id":"c1","reply":"  "}"#).unwrap_err().contains("reply"));
        assert!(call(&f, "mark_handled", r#"{"folder":$F,"id":"c1"}"#).unwrap_err().contains("reply"));
        // Nothing left behind: no lock, no temporary file.
        let names: Vec<_> = fs::read_dir(store_file.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1, "{names:?}");
    }

    #[test]
    fn ids_of_another_folder_are_refused() {
        let f = fixture("other");
        let other = format!("{}-other", f.folder);
        let args = format!(r#"{{"folder":{},"id":"c1","reply":"x"}}"#, Json::str(&other).compact());
        for tool in ["get_annotation", "mark_handled", "reopen"] {
            let e = f.server.call(tool, &json::parse(&args).unwrap()).unwrap_err().0;
            assert!(e.contains("belongs to another folder"), "{tool}: {e}");
        }
        assert_eq!(stored_status(&f, "c1").0, "pending");
    }

    #[test]
    fn a_store_that_cannot_be_read_is_reported_and_left_alone() {
        let f = fixture("corrupt");
        let file = f.server.store.file(&f.scope);
        fs::write(&file, "{ not json").unwrap();
        let e = call(&f, "list_annotations", r#"{"folder":$F}"#).unwrap_err();
        assert!(e.contains("cannot be read"), "{e}");
        assert!(call(&f, "mark_handled", r#"{"folder":$F,"id":"c1","reply":"x"}"#).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{ not json");
    }

    #[test]
    fn answers_the_protocol() {
        let f = fixture("protocol");
        let answer = |line: &str| handle(&f.server, line).map(|j| j.compact());
        let init = answer(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}"#).unwrap();
        assert!(init.contains(r#""protocolVersion":"2025-03-26""#), "{init}");
        assert!(init.contains(r#""tools":{"listChanged":false}"#), "{init}");
        assert_eq!(answer(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#), None);
        let tools = answer(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#).unwrap();
        for name in ["list_folders", "list_annotations", "get_annotation", "mark_handled", "reopen"] {
            assert!(tools.contains(&format!(r#""name":"{name}""#)), "{name}");
        }
        let call = answer(r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_folders","arguments":{}}}"#).unwrap();
        assert!(call.contains(r#""isError":false"#) && call.contains("structuredContent"), "{call}");
        let failed = answer(r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"reopen","arguments":{"folder":"x","id":"y"}}}"#).unwrap();
        assert!(failed.contains(r#""isError":true"#), "{failed}");
        assert!(answer(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"nope"}}"#).unwrap().contains("-32602"));
        assert!(answer(r#"{"jsonrpc":"2.0","id":6,"method":"nope"}"#).unwrap().contains("-32601"));
        assert!(answer("not json").unwrap().contains("-32700"));
        assert_eq!(answer(r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#).unwrap(), r#"{"jsonrpc":"2.0","id":7,"result":{}}"#);
    }
}
