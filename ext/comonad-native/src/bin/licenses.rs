//! Generates `src/app/licenses.json` and `THIRDPARTYNOTICES.md` from the
//! crates this app builds and the assets it vendors. Run it from
//! `ext/comonad-native` after changing dependencies:
//!
//! ```sh
//! cargo run --bin licenses
//! ```
//!
//! `src/app/Licenses.test.ts` fails when a Cargo.lock package has no entry,
//! so the committed notices cannot drift from the build.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    process::Command,
};

use serde_json::{Value, json};

/// A component in the notices.
struct Component {
    name: String,
    version: String,
    kind: String,
    license: String,
    source: String,
    texts: Vec<usize>,
}

struct Text {
    title: String,
    text: String,
}

fn main() {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest.parent().and_then(Path::parent).expect("the repository root");
    let packages = metadata(&manifest);
    let mut texts = Vec::new();
    let mut by_text: HashMap<String, usize> = HashMap::new();
    let mut canonical: HashMap<String, usize> = HashMap::new();

    let mut add_text = |title: &str, text: &str, texts: &mut Vec<Text>, by_text: &mut HashMap<String, usize>, canonical: &mut HashMap<String, usize>| {
        let id = *by_text.entry(text.to_owned()).or_insert_with(|| {
            let id = texts.len();
            texts.push(Text { title: title.to_owned(), text: text.to_owned() });
            id
        });
        canonical.entry(title.to_owned()).or_insert(id);
        id
    };

    // Every license file a crate ships, classified by its text and name.
    let mut files_by_package: HashMap<String, Vec<(String, String)>> = HashMap::new();
    for package in &packages {
        let name = package["name"].as_str().unwrap_or_default().to_owned();
        let manifest_path = package["manifest_path"].as_str().unwrap_or_default();
        let dir = Path::new(manifest_path).parent().unwrap_or(Path::new("."));
        let files = license_files(dir);
        for (file_name, text) in &files {
            let title = title_of(file_name, text);
            add_text(&title, text, &mut texts, &mut by_text, &mut canonical);
        }
        files_by_package.insert(name, files);
    }

    // The assets this repository vendors, with their licenses.
    let extras = [
        (
            "Comonad syntax themes",
            "1.0.0",
            "theme",
            "MIT",
            "https://comonad.app",
            "vendor/themes/LICENSE.comonad.txt",
        ),
        (
            "Inter",
            "4.1",
            "asset",
            "OFL-1.1",
            "https://github.com/rsms/inter",
            "src/app/ui-fonts/Inter-OFL.txt",
        ),
        (
            "JetBrains Mono",
            "2.304",
            "asset",
            "OFL-1.1",
            "https://github.com/JetBrains/JetBrainsMono",
            "src/app/ui-fonts/JetBrainsMono-OFL.txt",
        ),
        (
            "Newsreader",
            "26",
            "asset",
            "OFL-1.1",
            "https://github.com/productiontype/Newsreader",
            "src/app/reading-fonts/OFL.txt",
        ),
        (
            "VS Code Dark+ and Light+ themes",
            "2026-12-10",
            "theme",
            "MIT",
            "https://github.com/microsoft/vscode",
            "vendor/themes/LICENSE.vscode.txt",
        ),
        (
            "textmate-grammars-themes",
            "giallo 0.6.0 built-in",
            "grammar",
            "MIT",
            "https://github.com/shikijs/textmate-grammars-themes",
            "vendor/themes/LICENSE.shiki.txt",
        ),
        (
            "mermaid",
            "12.3.0",
            "asset",
            "MIT",
            "https://github.com/mermaid-js/mermaid",
            "vendor/mermaid/LICENSE",
        ),
        (
            "material-icon-theme",
            "5.40.0",
            "asset",
            "MIT",
            "https://github.com/material-extensions/vscode-material-icon-theme",
            "vendor/material-icon-theme/LICENSE",
        ),
        (
            "Lucide",
            "1.90.0",
            "asset",
            "ISC",
            "https://github.com/lucide-icons/lucide",
            "vendor/lucide/LICENSE",
        ),
        (
            "Zed One theme (test fixture)",
            "spike fixture",
            "theme",
            "Apache-2.0 OR GPL-3.0",
            "https://github.com/zed-industries/zed",
            "vendor/themes/LICENSE.zed-apache.txt",
        ),
    ];
    let mut manual: BTreeMap<String, (String, String, String, String, Vec<usize>)> = BTreeMap::new();
    for (name, version, kind, license, source, file) in extras {
        let text = std::fs::read_to_string(root.join(file))
            .unwrap_or_else(|e| panic!("{file}: {e}"));
        let title = title_of(file, &text);
        let id = add_text(&title, &text, &mut texts, &mut by_text, &mut canonical);
        manual.insert(
            name.to_owned(),
            (version.to_owned(), kind.to_owned(), license.to_owned(), source.to_owned(), vec![id]),
        );
    }

    let mut components = Vec::new();
    for package in &packages {
        let name = package["name"].as_str().unwrap_or_default();
        // A crate with no source is this repository's own.
        if package["source"].is_null() {
            continue;
        }
        let version = package["version"].as_str().unwrap_or_default().to_owned();
        let license = package["license"].as_str().unwrap_or("unknown").to_owned();
        let source = if name == "giallo" {
            "https://github.com/kermanx/giallo".to_owned()
        } else {
            format!("https://crates.io/crates/{name}/{version}")
        };
        let mut ids = Vec::new();
        if let Some(files) = files_by_package.get(name) {
            let mut seen = HashSet::new();
            for (file_name, text) in files {
                if !seen.insert(text.clone()) {
                    continue;
                }
                let title = title_of(file_name, text);
                ids.push(add_text(&title, text, &mut texts, &mut by_text, &mut canonical));
            }
        }
        if ids.is_empty() {
            for title in titles_of_license(&license) {
                if let Some(&id) = canonical.get(&title) {
                    ids.push(id);
                }
            }
        }
        if ids.is_empty() {
            panic!("{name} {version} has no license text (license: {license})");
        }
        components.push(Component {
            name: name.to_owned(),
            version,
            kind: "crate".to_owned(),
            license,
            source,
            texts: ids,
        });
    }
    for (name, (version, kind, license, source, ids)) in manual {
        components.push(Component { name, version, kind, license, source, texts: ids });
    }
    components.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.version.cmp(&b.version))
    });

    let data = json!({
        "components": components.iter().map(|component| json!({
            "name": component.name,
            "version": component.version,
            "kind": component.kind,
            "license": component.license,
            "source": component.source,
            "texts": component.texts,
        })).collect::<Vec<_>>(),
        "texts": texts.iter().map(|text| json!({
            "title": text.title,
            "text": text.text,
        })).collect::<Vec<_>>(),
    });
    let json_path = root.join("src/app/licenses.json");
    std::fs::write(&json_path, serde_json::to_string_pretty(&data).unwrap() + "\n")
        .unwrap_or_else(|e| panic!("{}: {e}", json_path.display()));

    let mut markdown = String::new();
    markdown.push_str("# Third-party notices\n\n");
    markdown.push_str(
        "Comonad ships the crates below, the grammars and themes giallo bundles, and the\n\
         themes, mermaid, Material Icon Theme icons and Lucide icons it vendors. giallo is used unmodified under EUPL-1.2;\n\
         its source is <https://github.com/kermanx/giallo> and the version this app builds is **0.6.0**.\n\
         The license texts follow the component list. This file and\n\
         `src/app/licenses.json` are generated by `cargo run --bin licenses` in\n\
         `ext/comonad-native`; `src/app/Licenses.test.ts` keeps them current.\n\n",
    );
    markdown.push_str("## Components\n\n| Component | Version | Kind | License | Source |\n|---|---|---|---|---|\n");
    for component in &components {
        markdown.push_str(&format!(
            "| {} | {} | {} | {} | {} |\n",
            component.name, component.version, component.kind, component.license, component.source
        ));
    }
    markdown.push_str("\n## License texts\n");
    for (i, text) in texts.iter().enumerate() {
        markdown.push_str(&format!("\n### {} ({})\n\n```text\n{}\n```\n", text.title, i, text.text.trim_end()));
    }
    let notices_path = root.join("THIRDPARTYNOTICES.md");
    std::fs::write(&notices_path, markdown).unwrap_or_else(|e| panic!("{}: {e}", notices_path.display()));
    eprintln!(
        "wrote {} components and {} license texts",
        components.len(),
        texts.len()
    );
}

fn metadata(manifest: &Path) -> Vec<Value> {
    let output = Command::new("cargo")
        .args(["metadata", "--format-version", "1", "--locked"])
        .current_dir(manifest)
        .output()
        .expect("cargo metadata");
    if !output.status.success() {
        panic!("cargo metadata failed: {}", String::from_utf8_lossy(&output.stderr));
    }
    let value: Value = serde_json::from_slice(&output.stdout).expect("cargo metadata JSON");
    value["packages"].as_array().cloned().unwrap_or_default()
}

fn license_files(dir: &Path) -> Vec<(String, String)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<(String, String)> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let upper = name.to_ascii_uppercase();
            if !(upper.starts_with("LICENSE")
                || upper.starts_with("LICENCE")
                || upper.starts_with("COPYING")
                || upper.starts_with("NOTICE"))
            {
                return None;
            }
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let text = std::fs::read_to_string(&path).ok()?;
            if text.trim().is_empty() {
                return None;
            }
            Some((name, text))
        })
        .collect();
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

fn title_of(file: &str, text: &str) -> String {
    let name = file.to_ascii_uppercase();
    let body = text.to_ascii_uppercase();
    if name.contains("EUPL") || body.contains("EUROPEAN UNION PUBLIC LICENCE") {
        "European Union Public Licence 1.2".into()
    } else if name.contains("LGPL") || body.contains("LESSER GENERAL PUBLIC LICENSE") {
        "GNU Lesser General Public License".into()
    } else if name.contains("AGPL") || body.contains("AFFERO GENERAL PUBLIC LICENSE") {
        "GNU Affero General Public License".into()
    } else if name.contains("GPL") || body.contains("GNU GENERAL PUBLIC LICENSE") {
        "GNU General Public License".into()
    } else if name.contains("MPL") || body.contains("MOZILLA PUBLIC LICENSE") {
        "Mozilla Public License 2.0".into()
    } else if name.contains("APACHE") || body.contains("APACHE LICENSE") {
        "Apache License 2.0".into()
    } else if name.contains("UNICODE") || body.contains("UNICODE, INC. LICENSE AGREEMENT") || body.contains("UNICODE LICENSE") {
        "Unicode License v3".into()
    } else if name.contains("UNLICENSE") || body.contains("THIS IS FREE AND UNENCUMBERED SOFTWARE") {
        "The Unlicense".into()
    } else if name.contains("CC0") || body.contains("CC0 1.0") {
        "CC0 1.0 Universal".into()
    } else if name.contains("ZLIB") || body.contains("THIS SOFTWARE IS PROVIDED 'AS-IS'") {
        "zlib License".into()
    } else if name.contains("BSD") || body.contains("REDISTRIBUTION AND USE IN SOURCE AND BINARY FORMS") {
        if body.contains("NEITHER THE NAME") { "BSD 3-Clause License".into() } else { "BSD 2-Clause License".into() }
    } else if name.contains("ISC") {
        "ISC License".into()
    } else if name.contains("MIT") || body.contains("PERMISSION IS HEREBY GRANTED, FREE OF CHARGE") {
        "MIT License".into()
    } else {
        format!("Other license ({file})")
    }
}

fn titles_of_license(license: &str) -> Vec<String> {
    let mut titles = Vec::new();
    let upper = license.to_ascii_uppercase();
    if upper.contains("MIT") {
        titles.push("MIT License".to_owned());
    }
    if upper.contains("APACHE") {
        titles.push("Apache License 2.0".to_owned());
    }
    if upper.contains("BSD-3") {
        titles.push("BSD 3-Clause License".to_owned());
    } else if upper.contains("BSD-2") {
        titles.push("BSD 2-Clause License".to_owned());
    }
    if upper.contains("ISC") {
        titles.push("ISC License".to_owned());
    }
    if upper.contains("UNICODE") {
        titles.push("Unicode License v3".to_owned());
    }
    if upper.contains("ZLIB") {
        titles.push("zlib License".to_owned());
    }
    if upper.contains("UNLICENSE") {
        titles.push("The Unlicense".to_owned());
    }
    if upper.contains("MPL") {
        titles.push("Mozilla Public License 2.0".to_owned());
    }
    titles
}
