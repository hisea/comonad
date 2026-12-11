//! Starts `comonad-mcp` as an agent does, speaks MCP to it on stdio and calls
//! each tool, against a store in a temporary data directory.

use std::io::{BufRead, BufReader, Write};
use std::process::{ChildStdin, ChildStdout, Command, Stdio};

use comonad_native::mcp::json::{Json, parse};
use comonad_native::mcp::store::store_file_name;

#[test]
fn an_agent_lists_gets_handles_and_reopens_annotations_over_stdio() {
    let root = std::env::temp_dir().join(format!("comonad-mcp-protocol-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder_path = root.join("project");
    std::fs::create_dir_all(&folder_path).unwrap();
    std::fs::write(folder_path.join("lib.rs"), "pub fn add(a: i32, b: i32) -> i32 {\n    a - b\n}\n").unwrap();
    let folder = folder_path.to_string_lossy().into_owned();
    let data = root.join("data");
    std::fs::create_dir_all(data.join("annotations")).unwrap();
    let store = format!(
        r#"{{"version":1,"folder":{},"annotations":[{{"kind":"comment","text":"Should be a + b.","id":"n1","path":"lib.rs","range":{{"start":{{"line":1,"column":4}},"end":{{"line":1,"column":9}}}},"quote":"a - b","before":"a: i32, b: i32) -> i32 {{\n    ","after":"\n}}\n","createdAt":"2026-12-10T00:00:00.000Z","status":"pending"}}]}}"#,
        Json::str(&folder).compact()
    );
    let store_file = data.join("annotations").join(store_file_name(&folder));
    std::fs::write(&store_file, store).unwrap();

    let mut child = Command::new(env!("CARGO_BIN_EXE_comonad-mcp"))
        .arg("--data-dir")
        .arg(&data)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    let mut agent = Agent {
        stdin: child.stdin.take().unwrap(),
        stdout: BufReader::new(child.stdout.take().unwrap()),
        next_id: 0,
    };
    let f = Json::str(&folder).compact();

    let init = agent.request("initialize", r#"{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}"#);
    assert_eq!(init.get("protocolVersion").and_then(Json::as_string).as_deref(), Some("2025-06-18"));
    assert_eq!(init.get("serverInfo").and_then(|s| s.get("name")).and_then(Json::as_string).as_deref(), Some("comonad"));
    // A notification gets no answer: the next line answers the next request.
    agent.send(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let tools = agent.request("tools/list", "{}");
    let names: Vec<String> = tools.get("tools").unwrap().as_array().unwrap().iter().map(|t| t.get("name").unwrap().as_string().unwrap()).collect();
    assert_eq!(names, ["list_folders", "list_annotations", "get_annotation", "mark_handled", "reopen"]);

    let folders = agent.call("list_folders", "{}".into());
    assert_eq!(
        folders.compact(),
        format!(r#"{{"folders":[{{"folder":{f},"branch":null,"commit":"","pending":1,"handled":0}}]}}"#)
    );

    let list = agent.call("list_annotations", format!(r#"{{"folder":{f}}}"#));
    let n1 = &list.get("annotations").unwrap().as_array().unwrap()[0];
    assert_eq!(n1.get("id").and_then(Json::as_string).as_deref(), Some("n1"));
    assert_eq!(n1.get("lines").unwrap().compact(), r#"{"start":2,"end":2}"#);
    assert_eq!(n1.get("body").and_then(Json::as_string).as_deref(), Some("Should be a + b."));
    assert_eq!(
        list.get("text").and_then(Json::as_string).unwrap(),
        "# Review notes\n\n1 note on 1 file. Line numbers are 1-based and refer to the files as they were when the notes were made.\n\n## `lib.rs`\n\n### 1. Comment on line 2\n\n```rust\na - b\n```\n\nShould be a + b.\n"
    );

    let one = agent.call("get_annotation", format!(r#"{{"folder":{f},"id":"n1"}}"#));
    assert_eq!(one.get("quote").and_then(Json::as_string).as_deref(), Some("a - b"));

    let handled = agent.call("mark_handled", format!(r#"{{"folder":{f},"id":"n1","reply":"Fixed the sign."}}"#));
    assert_eq!(handled.get("status").and_then(Json::as_string).as_deref(), Some("handled"));
    assert!(std::fs::read_to_string(&store_file).unwrap().contains(r#""reply": "Fixed the sign.""#));
    let pending = agent.call("list_annotations", format!(r#"{{"folder":{f}}}"#));
    assert_eq!(pending.get("count").and_then(Json::as_i64), Some(0));

    let reopened = agent.call("reopen", format!(r#"{{"folder":{f},"id":"n1"}}"#));
    assert_eq!(reopened.get("status").and_then(Json::as_string).as_deref(), Some("pending"));

    // A refused id is a tool error the agent reads, not a protocol error.
    let refused = agent.request("tools/call", &format!(r#"{{"name":"mark_handled","arguments":{{"folder":"/elsewhere","id":"n1","reply":"x"}}}}"#));
    assert_eq!(refused.get("isError"), Some(&Json::Bool(true)));

    // The annotated file was only read.
    assert_eq!(std::fs::read_to_string(folder_path.join("lib.rs")).unwrap(), "pub fn add(a: i32, b: i32) -> i32 {\n    a - b\n}\n");
    drop(agent);
    assert!(child.wait().unwrap().success());
    let _ = std::fs::remove_dir_all(&root);
}

/// The agent's end of the pipes.
struct Agent {
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: i64,
}

impl Agent {
    fn send(&mut self, line: &str) {
        writeln!(self.stdin, "{line}").unwrap();
        self.stdin.flush().unwrap();
    }

    /// Sends a request and gives the result of its answer, the next line.
    fn request(&mut self, method: &str, params: &str) -> Json {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&format!(r#"{{"jsonrpc":"2.0","id":{id},"method":"{method}","params":{params}}}"#));
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        let answer = parse(&line).unwrap_or_else(|e| panic!("{e}: {line}"));
        assert_eq!(answer.get("id").and_then(Json::as_i64), Some(id), "{line}");
        answer.get("result").cloned().unwrap_or_else(|| panic!("no result: {line}"))
    }

    /// Calls a tool that succeeds, and gives its structured content.
    fn call(&mut self, tool: &str, args: String) -> Json {
        let result = self.request("tools/call", &format!(r#"{{"name":"{tool}","arguments":{args}}}"#));
        assert_eq!(result.get("isError"), Some(&Json::Bool(false)), "{tool}: {}", result.compact());
        // The text content is the structured content, as JSON.
        let text = result.get("content").unwrap().as_array().unwrap()[0].get("text").unwrap().as_string().unwrap();
        let structured = result.get("structuredContent").unwrap().clone();
        assert_eq!(parse(&text).unwrap(), structured);
        structured
    }
}
