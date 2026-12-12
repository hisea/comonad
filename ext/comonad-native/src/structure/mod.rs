//! Code structure with tree-sitter: parse sessions for the open file and the
//! folder's symbol index.

pub mod document;
pub mod lang;
pub mod navigate;
pub mod index;
pub mod session;

/// The timing tests run one at a time: a budget is for the work alone.
#[cfg(test)]
pub(crate) static TIMING: std::sync::Mutex<()> = std::sync::Mutex::new(());
