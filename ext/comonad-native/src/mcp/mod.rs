//! The MCP server a coding agent starts to fetch Comonad's annotations
//! (`src/bin/comonad-mcp.rs`). It reads and writes the app's annotation store
//! with the app running or not; it uses nothing of nsh.

pub mod anchor;
pub mod export;
pub mod json;
pub mod server;
pub mod store;
