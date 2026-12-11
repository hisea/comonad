// What an image file is, and how it is named to the image element. The bytes
// are decoded by nsh's image element off the UI thread; only headers are read
// here, by the Rust module, so a huge image is noted before it is decoded.

import path from "path";
import { pathToFileURL } from "url";
import { Images } from "comonad-native";

/** The image formats the viewer shows. */
export type ImageFormat = "png" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "svg";

/** The formats, by extension. */
const BY_EXTENSION: Record<string, ImageFormat> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  jpe: "jpeg",
  gif: "gif",
  webp: "webp",
  bmp: "bmp",
  ico: "ico",
  svg: "svg",
};

/** The format `file`'s name gives, or `null` when it is not an image. */
export function imageFormatOf(file: string): ImageFormat | null {
  return BY_EXTENSION[path.extname(file).slice(1).toLowerCase()] ?? null;
}

/** Whether `file` is one of the image formats the viewer shows. */
export function isImage(file: string): boolean {
  return imageFormatOf(file) !== null;
}

/** Whether `file` is an SVG, which can be shown as its source too. */
export function isSvg(file: string): boolean {
  return imageFormatOf(file) === "svg";
}

/** How a format is shown in the header. */
export const FORMAT_LABEL: Record<ImageFormat, string> = {
  png: "PNG",
  jpeg: "JPEG",
  gif: "GIF",
  webp: "WebP",
  bmp: "BMP",
  ico: "ICO",
  svg: "SVG",
};

/** The MIME type of a format, for a data URI. */
export function mimeOf(format: ImageFormat): string {
  switch (format) {
    case "png":
      return "image/png";
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "bmp":
      return "image/bmp";
    case "ico":
      return "image/x-icon";
    case "svg":
      return "image/svg+xml";
  }
}

/** What the Rust module reads of an image's header. */
export interface ImageInfo {
  format: string;
  width: number;
  height: number;
  size: number;
  mtimeMs: number;
}

/** Reads `file`'s format and pixel size without decoding its pixels. */
export async function imageInfo(file: string): Promise<ImageInfo> {
  return Images.metadata(file);
}

/** The image element's source for `file` at `version`: a new URL makes it reload. */
export function imageSource(file: string, version: number): string {
  return `${pathToFileURL(file).href}?v=${version}`;
}

/**
 * `file` as a PNG data URI, for BMP and ICO images on a platform whose own
 * decoder does not read them. Decoded in Rust, off the UI thread.
 */
export async function imageFallback(file: string): Promise<string> {
  return Images.pngData(file);
}

/** Over this many bytes an image is shown only after "Open anyway". */
export const IMAGE_MAX_BYTES = 50 * 1024 * 1024;

/** Over this many pixels an image is shown only after "Open anyway". */
export const IMAGE_MAX_PIXELS = 100_000_000;

/** Whether an image of `width` × `height` and `size` bytes needs the note first. */
export function imageNeedsConfirm(width: number, height: number, size: number): boolean {
  // Dimensions that could not be measured cannot be shown to be under the limit.
  return size > IMAGE_MAX_BYTES || width <= 0 || height <= 0 || width * height > IMAGE_MAX_PIXELS;
}

/** A byte size as the header shows it: "12.3 KB", "4.1 MB". */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
