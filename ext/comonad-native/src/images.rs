//! Reading an image's details without decoding it, and the bytes of an image
//! at a git revision for the changes view. The image element decodes pixels
//! off the UI thread; this module only reads headers, so a large or huge image
//! is noted before any decoder sees it.

use std::path::Path;

use base64::Engine;
use nsh_core::prelude::*;

/// How many bytes of a file are read to recognize and measure it.
const HEADER_BYTES: usize = 64 * 1024;

/// The biggest image whose bytes the changes view carries to TSX.
const BLOB_LIMIT: u64 = 50 * 1024 * 1024;

/// The most pixels an old image may have before the changes view asks first.
const MAX_PIXELS: f64 = 100_000_000.0;

/// What an image file is, and how large it is.
#[derive(JsObject)]
pub struct ImageInfo {
    /// `png`, `jpeg`, `gif`, `webp`, `bmp`, `ico`, `svg`, or `unknown`.
    pub format: String,
    /// Width in pixels (an SVG's in points).
    pub width: f64,
    /// Height in pixels (an SVG's in points).
    pub height: f64,
    /// The file's size in bytes.
    pub size: f64,
    /// Its modification time, as `fs.stat`'s `mtimeMs`.
    pub mtime_ms: f64,
}

/// An image at a git revision, as a data URI and its details.
#[derive(JsObject)]
pub struct GitImage {
    /// `data:<mime>;base64,…`; empty when the image is over [`BLOB_LIMIT`].
    pub data: String,
    /// `png`, `jpeg`, `gif`, `webp`, `bmp`, `ico`, `svg`, or `unknown`.
    pub format: String,
    /// Width in pixels (an SVG's in points).
    pub width: f64,
    /// Height in pixels (an SVG's in points).
    pub height: f64,
    /// The blob's size in bytes.
    pub size: f64,
}

/// Reading an image's header, and a git blob's bytes.
#[module]
pub struct Images;

#[module]
impl Images {
    /// `path`'s format and pixel size, from its header: no pixels are decoded.
    /// Rejects when the file cannot be read.
    pub fn metadata(path: String) -> Later<ImageInfo> {
        Later::new(async move {
            let result = blocking(move || info(Path::new(&path))).await.map_err(|e| e.to_string())?;
            result.map_err(|e| e.to_string())
        })
    }

    /// The bytes of blob `id` in the git repository `folder`, as a data URI,
    /// with its format and pixel size. Only a header is read, and no image is
    /// decoded, while the blob is over the size limit or its pixel count is
    /// over 100 megapixels; `allow_large` (the user chose Open anyway) reads
    /// and converts it. `null` when git cannot read the blob.
    pub fn git_blob(folder: String, id: String, allow_large: bool) -> Later<Option<GitImage>> {
        Later::new(async move {
            let result = blocking(move || blob(&folder, &id, allow_large)).await.map_err(|e| e.to_string())?;
            result.map_err(|e| e.to_string())
        })
    }

    /// `path` as a PNG data URI: for BMP and ICO files, which some platforms'
    /// own image decoders do not read. Decoding and encoding are Rust's, off
    /// the UI thread; the caller has already applied its size guard.
    pub fn png_data(path: String) -> Later<String> {
        Later::new(async move {
            let result = blocking(move || {
                let bytes = std::fs::read(&path)?;
                png_data_uri(&bytes).map_err(std::io::Error::other)
            })
            .await
            .map_err(|e| e.to_string())?;
            result.map_err(|e| e.to_string())
        })
    }
}

fn mtime_ms(meta: &std::fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// The header of the file at `path`.
pub fn info(path: &Path) -> std::io::Result<ImageInfo> {
    let meta = std::fs::metadata(path)?;
    let mut head = Vec::with_capacity(HEADER_BYTES);
    {
        use std::io::Read;
        let file = std::fs::File::open(path)?;
        file.take(HEADER_BYTES as u64).read_to_end(&mut head)?;
    }
    let format = format_of(path, &head);
    let (width, height) = if format == "svg" {
        svg_size(&head)
    } else {
        match imagesize::size(path) {
            Ok(size) => {
                let (mut width, mut height) = (size.width as f64, size.height as f64);
                // imagesize gives a top-down BMP's negative height as u32.
                if format == "bmp" {
                    width = bmp_extent(size.width);
                    height = bmp_extent(size.height);
                }
                (width, height)
            }
            Err(_) => (0.0, 0.0),
        }
    };
    Ok(ImageInfo {
        format,
        width,
        height,
        size: meta.len() as f64,
        mtime_ms: mtime_ms(&meta),
    })
}

/// A BMP extent as its signed 32-bit header field: a negative height is a
/// top-down bitmap, and its size is the absolute value.
fn bmp_extent(n: usize) -> f64 {
    (n as u32 as i32).unsigned_abs() as f64
}

/// The format a file's name and first bytes name.
pub fn format_of(path: &Path, head: &[u8]) -> String {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        return "png".into();
    }
    if head.starts_with(b"\xff\xd8\xff") {
        return "jpeg".into();
    }
    if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        return "gif".into();
    }
    if head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        return "webp".into();
    }
    if head.starts_with(b"BM") {
        return "bmp".into();
    }
    if head.starts_with(b"\0\0\x01\0") {
        return "ico".into();
    }
    let text = String::from_utf8_lossy(&head[..head.len().min(4096)]);
    if looks_like_svg(&text) {
        return "svg".into();
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "png".into(),
        Some("jpg" | "jpeg" | "jpe") => "jpeg".into(),
        Some("gif") => "gif".into(),
        Some("webp") => "webp".into(),
        Some("bmp") => "bmp".into(),
        Some("ico") => "ico".into(),
        Some("svg" | "svgz") => "svg".into(),
        _ => "unknown".into(),
    }
}

/// Whether `text` starts an SVG document (allowing an XML declaration,
/// comments and whitespace).
fn looks_like_svg(text: &str) -> bool {
    let mut rest = text.trim_start_matches('\u{feff}').trim_start();
    while rest.starts_with("<?xml") || rest.starts_with("<!--") || rest.starts_with("<!DOCTYPE") {
        let end = if rest.starts_with("<?xml") {
            rest.find("?>").map(|i| i + 2)
        } else if rest.starts_with("<!--") {
            rest.find("-->").map(|i| i + 3)
        } else {
            rest.find('>').map(|i| i + 1)
        };
        let Some(end) = end else { return false };
        rest = rest[end..].trim_start();
    }
    rest.starts_with("<svg")
}

/// An SVG's size in points: its `width` and `height`, or its `viewBox`.
/// `0 × 0` when it names neither.
fn svg_size(head: &[u8]) -> (f64, f64) {
    let text = String::from_utf8_lossy(head);
    let Some(tag) = root_svg_tag(&text) else { return (0.0, 0.0) };
    let width = svg_length(tag, "width");
    let height = svg_length(tag, "height");
    if let (Some(w), Some(h)) = (width, height) {
        return (w, h);
    }
    if let Some(view) = attr(tag, "viewBox") {
        let nums: Vec<f64> = view
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter_map(|n| n.parse().ok())
            .collect();
        if nums.len() == 4 {
            let w = width.unwrap_or(nums[2]);
            let h = height.unwrap_or(nums[3]);
            return (w, h);
        }
    }
    (width.unwrap_or(0.0), height.unwrap_or(0.0))
}

/// The document root's `<svg …>` tag: the XML declaration, comments and the
/// doctype before it are skipped, so a commented-out `<svg>` is never the
/// root. The tag ends at the `>` outside its quoted values.
fn root_svg_tag(text: &str) -> Option<&str> {
    let mut rest = text.strip_prefix('\u{feff}').unwrap_or(text).trim_start();
    loop {
        if rest.starts_with("<?") {
            let end = rest.find("?>")?;
            rest = rest[end + 2..].trim_start();
            continue;
        }
        if rest.starts_with("<!--") {
            let end = rest.find("-->")?;
            rest = rest[end + 3..].trim_start();
            continue;
        }
        if rest.starts_with("<!") {
            let mut quote: Option<char> = None;
            let mut bracket = 0usize;
            let mut end = None;
            for (i, c) in rest.char_indices() {
                if let Some(q) = quote {
                    if c == q {
                        quote = None;
                    }
                    continue;
                }
                match c {
                    '"' | '\'' => quote = Some(c),
                    '[' => bracket += 1,
                    ']' => bracket = bracket.saturating_sub(1),
                    '>' if bracket == 0 => {
                        end = Some(i);
                        break;
                    }
                    _ => {}
                }
            }
            rest = rest[end? + 1..].trim_start();
            continue;
        }
        if !rest.starts_with('<') {
            let at = rest.find('<')?;
            rest = &rest[at..];
            continue;
        }
        let name = &rest[1..];
        let is_svg = name.len() >= 3
            && name.as_bytes()[..3].eq_ignore_ascii_case(b"svg")
            && matches!(name.as_bytes().get(3), None | Some(b'>') | Some(b'/') | Some(b' ') | Some(b'\t') | Some(b'\n') | Some(b'\r'));
        if !is_svg {
            return None;
        }
        let mut quote: Option<char> = None;
        for (i, c) in rest.char_indices() {
            if let Some(q) = quote {
                if c == q {
                    quote = None;
                }
                continue;
            }
            if c == '"' || c == '\'' {
                quote = Some(c);
            } else if c == '>' {
                return Some(&rest[..i + 1]);
            }
        }
        return None;
    }
}

/// The value of `name` in the tag `tag`, without quotes.
fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let bytes = tag.as_bytes();
    let is_space = |b: u8| matches!(b, b' ' | b'\t' | b'\n' | b'\r');
    let mut i = 0;
    // The element name, `<svg`.
    while i < bytes.len() && !is_space(bytes[i]) {
        i += 1;
    }
    while i < bytes.len() {
        while i < bytes.len() && is_space(bytes[i]) {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            return None;
        }
        let start = i;
        while i < bytes.len() && !is_space(bytes[i]) && !matches!(bytes[i], b'=' | b'>' | b'/') {
            i += 1;
        }
        let candidate = &tag[start..i];
        while i < bytes.len() && is_space(bytes[i]) {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < bytes.len() && is_space(bytes[i]) {
            i += 1;
        }
        if i >= bytes.len() {
            return None;
        }
        let quote = bytes[i];
        let (value_start, value_end);
        if quote == b'"' || quote == b'\'' {
            i += 1;
            value_start = i;
            while i < bytes.len() && bytes[i] != quote {
                i += 1;
            }
            value_end = i;
            if i < bytes.len() {
                i += 1;
            }
        } else {
            value_start = i;
            while i < bytes.len() && !is_space(bytes[i]) && !matches!(bytes[i], b'>' | b'/') {
                i += 1;
            }
            value_end = i;
        }
        if candidate == name {
            return Some(&tag[value_start..value_end]);
        }
    }
    None
}

/// A CSS length in points; `%`, `em` and unitless values are not points.
fn svg_length(tag: &str, name: &str) -> Option<f64> {
    let value = attr(tag, name)?.trim();
    let numeric = value
        .trim_end_matches(|c: char| c.is_ascii_alphabetic() || c == '%')
        .trim();
    let n: f64 = numeric.parse().ok()?;
    let lower = value.to_ascii_lowercase();
    if lower.ends_with('%') || lower.ends_with("em") || lower.ends_with("ex") {
        return None;
    }
    if lower.ends_with("pt") {
        return Some(n);
    }
    if lower.ends_with("pc") {
        return Some(n * 12.0);
    }
    if lower.ends_with("in") {
        return Some(n * 72.0);
    }
    if lower.ends_with("cm") {
        return Some(n * 72.0 / 2.54);
    }
    if lower.ends_with("mm") {
        return Some(n * 72.0 / 25.4);
    }
    Some(n)
}

/// The bytes of blob `id` in repository `folder`, with its details. A blob
/// over [`BLOB_LIMIT`] is only sized and its header read; an image over
/// [`MAX_PIXELS`] is not decoded or converted until `allow_large`.
pub fn blob(folder: &str, id: &str, allow_large: bool) -> std::io::Result<Option<GitImage>> {
    // Only an object id reaches git: never an option or a revision expression.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Ok(None);
    }
    let size = match git_text(folder, &["cat-file", "-s", id]) {
        Some(text) => match text.trim().parse::<u64>() {
            Ok(n) => n,
            Err(_) => return Ok(None),
        },
        None => return Ok(None),
    };
    // Header first, for every format: no decode, and no full object, before the guard.
    let head = blob_head(folder, id).unwrap_or_default();
    let head_format = format_of(Path::new(""), &head);
    let (head_width, head_height) = dimensions(&head, &head_format);
    let head_known = head_width > 0.0 && head_height > 0.0;
    // Without dimensions the image cannot be shown to be under the limit: ask first.
    if !allow_large && (size > BLOB_LIMIT || !head_known || head_width * head_height > MAX_PIXELS) {
        return Ok(Some(GitImage {
            data: String::new(),
            format: head_format,
            width: head_width,
            height: head_height,
            size: size as f64,
        }));
    }
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(folder)
        .arg("cat-file")
        .arg("blob")
        .arg(id)
        .output();
    let out = match out {
        Ok(out) if out.status.success() => out,
        _ => return Ok(None),
    };
    let bytes = out.stdout;
    let format = format_of(Path::new(""), &bytes);
    let (width, height) = dimensions(&bytes, &format);
    // A header the first bytes could not measure (a JPEG's frame far in) is checked again here.
    if !allow_large && width * height > MAX_PIXELS {
        return Ok(Some(GitImage { data: String::new(), format, width, height, size: bytes.len() as f64 }));
    }
    let data = if format == "bmp" || format == "ico" {
        // The app always gets a PNG for these: a platform decoder may not read them.
        png_data_uri(&bytes).unwrap_or_else(|_| base64_uri(&format, &bytes))
    } else {
        base64_uri(&format, &bytes)
    };
    Ok(Some(GitImage { data, format, width, height, size: bytes.len() as f64 }))
}

/// The text `git -C folder <args>` gives, when it succeeds.
fn git_text(folder: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(args)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

/// The first bytes of blob `id`, from a git process stopped once they are read:
/// a huge object is never buffered.
fn blob_head(folder: &str, id: &str) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut child = std::process::Command::new("git")
        .arg("-C")
        .arg(folder)
        .arg("cat-file")
        .arg("blob")
        .arg(id)
        .stdout(std::process::Stdio::piped())
        .spawn()
        .ok()?;
    let mut head = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        let _ = stdout.take(HEADER_BYTES as u64).read_to_end(&mut head);
    }
    let _ = child.kill();
    let _ = child.wait();
    Some(head)
}

/// A data URI of `bytes` in `format`.
fn base64_uri(format: &str, bytes: &[u8]) -> String {
    let mime = match format {
        "png" => "image/png",
        "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    };
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// `bytes` encoded as PNG, in a data URI.
fn png_data_uri(bytes: &[u8]) -> Result<String, String> {
    let picture = image::load_from_memory(bytes).map_err(|e| e.to_string())?;
    let mut png = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut png, image::ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.into_inner())
    ))
}

/// A picture's size from its header bytes.
fn dimensions(bytes: &[u8], format: &str) -> (f64, f64) {
    if format == "svg" {
        return svg_size(bytes);
    }
    match imagesize::blob_size(bytes) {
        Ok(size) => {
            if format == "bmp" {
                (bmp_extent(size.width), bmp_extent(size.height))
            } else {
                (size.width as f64, size.height as f64)
            }
        }
        Err(_) => (0.0, 0.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut v = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        v.extend_from_slice(&width.to_be_bytes());
        v.extend_from_slice(&height.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    #[test]
    fn recognizes_each_format_by_its_header() {
        assert_eq!(format_of(Path::new("a.png"), &png(1, 1)), "png");
        assert_eq!(format_of(Path::new("a.jpg"), b"\xff\xd8\xff\xe0rest"), "jpeg");
        assert_eq!(format_of(Path::new("a.gif"), b"GIF89a......"), "gif");
        assert_eq!(format_of(Path::new("a.webp"), b"RIFF\0\0\0\0WEBPVP8 "), "webp");
        assert_eq!(format_of(Path::new("a.bmp"), b"BM\0\0\0\0"), "bmp");
        assert_eq!(format_of(Path::new("a.ico"), b"\0\0\x01\0rest"), "ico");
        assert_eq!(format_of(Path::new("a.svg"), br#"<?xml version="1.0"?><svg width="10" height="20"/>"#), "svg");
        assert_eq!(format_of(Path::new("a.txt"), b"hello"), "unknown");
    }

    #[test]
    fn measures_an_svg_from_width_and_view_box() {
        assert_eq!(svg_size(br#"<svg width="120" height="40"></svg>"#), (120.0, 40.0));
        assert_eq!(svg_size(br#"<svg viewBox="0 0 24 12"></svg>"#), (24.0, 12.0));
        assert_eq!(svg_size(br#"<svg width="10px" viewBox="0 0 5 4"></svg>"#), (10.0, 4.0));
    }

    #[test]
    fn svg_attributes_match_their_exact_names_only() {
        assert_eq!(svg_size(br#"<svg data-width="1" width="20000" height="6000"></svg>"#), (20_000.0, 6_000.0));
        assert_eq!(svg_size(br#"<svg stroke-width="1" width="12" height="8"></svg>"#), (12.0, 8.0));
        assert_eq!(svg_size(br#"<svg data-viewBox="0 0 2 1" viewBox="0 0 24 12"></svg>"#), (24.0, 12.0));
        assert_eq!(svg_size(br#"<svg title="a width=1" width="7" height="5"></svg>"#), (7.0, 5.0));
    }

    #[test]
    fn svg_measurement_uses_the_document_root_not_a_comment() {
        assert_eq!(
            svg_size(br#"<!-- <svg width="1" height="1"> --><svg width="20000" height="6000"></svg>"#),
            (20_000.0, 6_000.0)
        );
        assert_eq!(
            svg_size(br#"<?xml version="1.0"?><!-- before --><svg viewBox="0 0 24 12"></svg>"#),
            (24.0, 12.0)
        );
        assert_eq!(svg_size(br#"<!DOCTYPE svg><svg width="7" height="5"></svg>"#), (7.0, 5.0));
    }

    #[test]
    fn a_large_bmp_blob_keeps_only_its_header_until_asked() {
        let dir = std::env::temp_dir().join(format!(
            "comonad-image-git-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut bmp = vec![0u8; 54];
        bmp[0] = b'B';
        bmp[1] = b'M';
        bmp[2..6].copy_from_slice(&54u32.to_le_bytes());
        bmp[10..14].copy_from_slice(&54u32.to_le_bytes());
        bmp[14..18].copy_from_slice(&40u32.to_le_bytes());
        bmp[18..22].copy_from_slice(&20_000i32.to_le_bytes());
        bmp[22..26].copy_from_slice(&6_000i32.to_le_bytes());
        bmp[26..28].copy_from_slice(&1u16.to_le_bytes());
        bmp[28..30].copy_from_slice(&24u16.to_le_bytes());
        std::fs::write(dir.join("large.bmp"), &bmp).unwrap();

        let run = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .arg("-C")
                .arg(&dir)
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}");
            String::from_utf8(out.stdout).unwrap()
        };
        run(&["init", "-q"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test"]);
        run(&["add", "large.bmp"]);
        run(&["commit", "-qm", "large"]);
        let id = run(&["rev-parse", "HEAD:large.bmp"]).trim().to_string();

        let got = blob(dir.to_str().unwrap(), &id, false).unwrap().unwrap();
        assert_eq!(got.format, "bmp");
        assert_eq!((got.width, got.height), (20_000.0, 6_000.0));
        assert!(got.data.is_empty(), "a large base image is not decoded before Open anyway");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_jpeg_beyond_the_header_probe_is_not_buffered_before_asking() {
        let dir = std::env::temp_dir().join(format!(
            "comonad-image-jpeg-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        // A large metadata segment pushes SOF0 past the 64 KiB header probe.
        let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe1, 0xff, 0xfe];
        jpeg.resize(65_538, 0);
        jpeg.extend_from_slice(&[0xff, 0xc0, 0x00, 0x11, 0x08]);
        jpeg.extend_from_slice(&6_000u16.to_be_bytes());
        jpeg.extend_from_slice(&20_000u16.to_be_bytes());
        jpeg.extend_from_slice(&[0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
        std::fs::write(dir.join("large.jpg"), &jpeg).unwrap();

        let run = |args: &[&str]| {
            let out = std::process::Command::new("git")
                .arg("-C")
                .arg(&dir)
                .args(args)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}");
            String::from_utf8(out.stdout).unwrap()
        };
        run(&["init", "-q"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test"]);
        run(&["add", "large.jpg"]);
        run(&["commit", "-qm", "large"]);
        let id = run(&["rev-parse", "HEAD:large.jpg"]).trim().to_string();

        let got = blob(dir.to_str().unwrap(), &id, false).unwrap().unwrap();
        assert_eq!(got.format, "jpeg");
        assert!(got.data.is_empty(), "an unmeasured blob is not buffered before Open anyway");
        assert_eq!(got.size, jpeg.len() as f64);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_a_png_header_without_decoding_it() {
        let dir = std::env::temp_dir().join(format!("comonad-image-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.png");
        std::fs::write(&path, png(123, 321)).unwrap();
        let info = info(&path).unwrap();
        assert_eq!(info.format, "png");
        assert_eq!((info.width, info.height), (123.0, 321.0));
        assert_eq!(info.size, 29.0);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
