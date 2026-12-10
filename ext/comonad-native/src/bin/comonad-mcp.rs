//! `comonad-mcp`: Comonad's annotations over MCP, on stdio, for a coding agent
//! to start. See "Annotations over MCP" in the README.

use std::path::PathBuf;
use std::process::ExitCode;

use comonad_native::mcp::server::{Server, serve};
use comonad_native::mcp::store::default_data_dir;

const USAGE: &str = "Usage: comonad-mcp [--data-dir DIR]

Serves Comonad's annotations over MCP on standard input and output, for a
coding agent to start. DIR is Comonad's data directory (default: the one the
app uses, e.g. ~/Library/Application Support/app.comonad on macOS).";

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
