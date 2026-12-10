//! `comonad-mcp`: Comonad's annotations over MCP, on stdio, for a coding agent
//! to start. See "Annotations over MCP" in the README.

use std::path::PathBuf;
use std::process::ExitCode;

use comonad_native::mcp::server::{Server, serve};
use comonad_native::mcp::store::default_data_dir;

const USAGE: &str = "Usage: comonad-mcp [--data-dir DIR]

Serves Comonad's annotations over MCP on standard input and output, for a
coding agent to start. They are in the app's data directory (e.g.
~/Library/Application Support/app.comonad on macOS), the only place the app
keeps them, and the server reads them there.

--data-dir DIR is for tests: DIR stands for the app's data directory. The app
never uses another one, so a server given another DIR does not share the
app's annotations. Agents are configured without it.";

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let mut data_dir: Option<PathBuf> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--data-dir" => match args.next() {
                Some(dir) => data_dir = Some(PathBuf::from(dir)),
                None => return usage("--data-dir needs a directory"),
            },
            "-h" | "--help" => {
                println!("{USAGE}");
                return ExitCode::SUCCESS;
            }
            other => return usage(&format!("unknown argument {other}")),
        }
    }
    let Some(data_dir) = data_dir.or_else(default_data_dir) else {
        return usage("no data directory: give --data-dir");
    };
    let server = Server::new(&data_dir);
    match serve(&server, std::io::stdin().lock(), std::io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("comonad-mcp: {e}");
            ExitCode::FAILURE
        }
    }
}

fn usage(problem: &str) -> ExitCode {
    eprintln!("comonad-mcp: {problem}\n\n{USAGE}");
    ExitCode::from(2)
}
