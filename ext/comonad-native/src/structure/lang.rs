//! The languages with structure features: their grammar and queries. Which
//! file is which language is the highlighter's decision
//! (`highlight::language_family`), so the two never disagree; a file of
//! another language has no structure features.
//!
//! The queries are the app's own, in `queries/`, with one set of capture
//! names for every language: `@def.<kind>` with `@name` for the outline and
//! the folder index, `@scope` and `@local` for names that are local to a
//! part of a file.

use std::sync::OnceLock;

use tree_sitter::{Language, Query};

use crate::highlight::language_family;

/// One language's grammar and compiled queries.
pub struct Lang {
    /// The highlighter's name for it.
    pub id: &'static str,
    pub language: Language,
    /// `@def.<kind>` / `@name`; `None` for Markdown, whose headings are read from the tree.
    pub definitions: Option<Query>,
    /// `@scope` / `@local`.
    pub locals: Option<Query>,
}

struct Source {
    id: &'static str,
    language: fn() -> Language,
    definitions: &'static [&'static str],
    locals: &'static [&'static str],
}

macro_rules! query {
    ($name:literal) => {
        include_str!(concat!("queries/", $name, ".scm"))
    };
}

const SOURCES: &[Source] = &[
    Source { id: "rust", language: || tree_sitter_rust::LANGUAGE.into(), definitions: &[query!("rust")], locals: &[query!("rust.locals")] },
    Source { id: "typescript", language: || tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(), definitions: &[query!("ecma"), query!("typescript")], locals: &[query!("ecma.locals"), query!("typescript.locals")] },
    Source { id: "tsx", language: || tree_sitter_typescript::LANGUAGE_TSX.into(), definitions: &[query!("ecma"), query!("typescript")], locals: &[query!("ecma.locals"), query!("typescript.locals")] },
    Source { id: "javascript", language: || tree_sitter_javascript::LANGUAGE.into(), definitions: &[query!("ecma"), query!("javascript")], locals: &[query!("ecma.locals"), query!("javascript.locals")] },
    Source { id: "python", language: || tree_sitter_python::LANGUAGE.into(), definitions: &[query!("python")], locals: &[query!("python.locals")] },
    Source { id: "go", language: || tree_sitter_go::LANGUAGE.into(), definitions: &[query!("go")], locals: &[query!("go.locals")] },
    Source { id: "java", language: || tree_sitter_java::LANGUAGE.into(), definitions: &[query!("java")], locals: &[query!("java.locals")] },
    Source { id: "c", language: || tree_sitter_c::LANGUAGE.into(), definitions: &[query!("c")], locals: &[query!("c.locals")] },
    Source { id: "cpp", language: || tree_sitter_cpp::LANGUAGE.into(), definitions: &[query!("cpp"), query!("c")], locals: &[query!("c.locals")] },
    Source { id: "csharp", language: || tree_sitter_c_sharp::LANGUAGE.into(), definitions: &[query!("csharp")], locals: &[query!("csharp.locals")] },
    Source { id: "ruby", language: || tree_sitter_ruby::LANGUAGE.into(), definitions: &[query!("ruby")], locals: &[query!("ruby.locals")] },
    Source { id: "swift", language: || tree_sitter_swift::LANGUAGE.into(), definitions: &[query!("swift")], locals: &[query!("swift.locals")] },
    Source { id: "kotlin", language: || tree_sitter_kotlin_ng::LANGUAGE.into(), definitions: &[query!("kotlin")], locals: &[query!("kotlin.locals")] },
    Source { id: "php", language: || tree_sitter_php::LANGUAGE_PHP.into(), definitions: &[query!("php")], locals: &[query!("php.locals")] },
    Source { id: "lua", language: || tree_sitter_lua::LANGUAGE.into(), definitions: &[query!("lua")], locals: &[query!("lua.locals")] },
    Source { id: "json", language: || tree_sitter_json::LANGUAGE.into(), definitions: &[query!("json")], locals: &[] },
    Source { id: "yaml", language: || tree_sitter_yaml::LANGUAGE.into(), definitions: &[query!("yaml")], locals: &[] },
    Source { id: "toml", language: || tree_sitter_toml_ng::LANGUAGE.into(), definitions: &[query!("toml")], locals: &[] },
    Source { id: "markdown", language: || tree_sitter_md::LANGUAGE.into(), definitions: &[], locals: &[] },
    Source { id: "html", language: || tree_sitter_html::LANGUAGE.into(), definitions: &[query!("html")], locals: &[] },
    Source { id: "css", language: || tree_sitter_css::LANGUAGE.into(), definitions: &[query!("css")], locals: &[] },
    Source { id: "shellscript", language: || tree_sitter_bash::LANGUAGE.into(), definitions: &[query!("bash")], locals: &[query!("bash.locals")] },
];

/// Every language's name, for tests and the README.
pub fn names() -> impl Iterator<Item = &'static str> {
    SOURCES.iter().map(|source| source.id)
}

fn compile(language: &Language, parts: &[&str]) -> Result<Option<Query>, String> {
    if parts.is_empty() {
        return Ok(None);
    }
    Query::new(language, &parts.join("\n"))
        .map(Some)
        .map_err(|e| e.to_string())
}

fn build(source: &Source) -> Result<Lang, String> {
    let language = (source.language)();
    Ok(Lang {
        id: source.id,
        definitions: compile(&language, source.definitions)?,
        locals: compile(&language, source.locals)?,
        language,
    })
}

/// The language named `id`, compiled once; `None` for a language without
/// structure features (or whose queries do not compile, which a test forbids).
pub fn by_id(id: &str) -> Option<&'static Lang> {
    static BUILT: [OnceLock<Option<Lang>>; 64] = [const { OnceLock::new() }; 64];
    let index = SOURCES.iter().position(|source| source.id == id)?;
    BUILT[index]
        .get_or_init(|| {
            build(&SOURCES[index])
                .inspect_err(|e| log::error!("structure queries for {id}: {e}"))
                .ok()
        })
        .as_ref()
}

/// The language of the file at `path`.
pub fn for_path(path: &str) -> Option<&'static Lang> {
    by_id(&language_family(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_grammar_loads_and_its_queries_compile() {
        for source in SOURCES {
            let lang = build(source).unwrap_or_else(|e| panic!("{}: {e}", source.id));
            let mut parser = tree_sitter::Parser::new();
            parser
                .set_language(&lang.language)
                .unwrap_or_else(|e| panic!("{}: {e}", source.id));
        }
    }

    #[test]
    fn files_get_the_highlighters_language() {
        for (path, id) in [
            ("a.rs", "rust"),
            ("a.tsx", "tsx"),
            ("a.jsx", "javascript"),
            ("a.py", "python"),
            ("a.h", "c"),
            ("a.hpp", "cpp"),
            ("a.kts", "kotlin"),
            ("a.yml", "yaml"),
            ("a.md", "markdown"),
            ("a.zsh", "shellscript"),
        ] {
            assert_eq!(for_path(path).map(|l| l.id), Some(id), "{path}");
        }
        assert!(for_path("notes.txt").is_none());
        assert!(for_path("query.sql").is_none());
    }
}
