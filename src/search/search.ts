// Search in file contents (cmd+shift+F). Exact and regex searches use
// `git grep` in a repository and a walk over the folder outside one; fuzzy
// searches prefilter with `git grep` on the rarest literal term, then score
// the candidate lines with Quick Open's fuzzy scoring. Parsing, matching,
// scoring and glob filtering are native (`ext/comonad-native`), off the UI
// thread, so a repository with tens of thousands of lines stays responsive.

import fs from "fs/promises";
import { Search, type SearchHit, type SearchOptions } from "comonad-native";
import { absoluteIn } from "../annotations/paths";
import { decodeText } from "../files/file";
import type { Git, GitOutput } from "../diff/git";
import type { FileIndex } from "./fileIndex";

/** The most matches the panel shows. */
export const SEARCH_HIT_LIMIT = 2_000;
/** A file larger than this is skipped. */
export const SEARCH_MAX_FILE_BYTES = 1_000_000;
/** How long typing waits before a search starts, in milliseconds. */
export const SEARCH_DEBOUNCE_MS = 150;

export type { SearchHit };

/** What the panel asks for. */
export interface SearchRequest {
  query: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  fuzzy: boolean;
  /** Include patterns, and patterns starting with "!", separated by commas. */
  globs: string;
}

/** What a search reads: git, the folder's files and their text. */
export interface SearchSource {
  /** Runs git in the folder; `null` outside git or when it cannot run. */
  git: Git | null;
  /** The folder's files, relative with "/" separators. */
  files(): Promise<readonly string[]>;
  /** The text of a relative file; `null` when it is binary, too large or unreadable. */
  read(relative: string): Promise<string | null>;
  /** The file's size, `null` when it cannot be read. */
  size(relative: string): Promise<number | null>;
}

/** A search's results so far. */
export interface SearchUpdate {
  hits: readonly SearchHit[];
  /** Files read so far; for a git search, the files with matches. */
  scanned: number;
  done: boolean;
  /** There were more than `SEARCH_HIT_LIMIT` matches. */
  capped: boolean;
}

export interface SearchHooks {
  update(update: SearchUpdate): void;
  /** The query changed: nothing more is reported. */
  cancelled(): boolean;
}

export type SearchOutcome =
  | { state: "ok" | "cancelled"; scanned: number; capped: boolean }
  | { state: "error"; message: string; scanned: number; capped: boolean };

interface Globs {
  include: string[];
  exclude: string[];
}

/** The include and exclude patterns of the field: comma separated, "!" excludes. */
export function parseGlobs(value: string): Globs {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const raw of value.split(",")) {
    const part = raw.trim();
    if (part.length === 0) continue;
    if (part.startsWith("!")) {
      const pattern = part.slice(1).trim();
      if (pattern.length > 0) exclude.push(pattern);
    } else {
      include.push(part);
    }
  }
  return { include, exclude };
}

/** One pattern as a git pathspec. */
function pathspec(pattern: string, exclude: boolean): string {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  const literal = normalized.replace(/\/+$/, "");
  if (!/[*?[]/.test(normalized)) {
    if (literal.length === 0) return exclude ? ":(exclude)." : ".";
    return `${exclude ? ":(exclude)" : ""}${literal}`;
  }
  let body = normalized;
  // A pattern without a slash names a file anywhere, as git's own wildcards do.
  if (!body.includes("/")) body = `**/${body}`;
  if (body.endsWith("/")) body += "**";
  return `${exclude ? ":(glob,exclude)" : ":(glob)"}${body}`;
}

/** The pathspecs of `globs`, with "." when there is no include pattern. */
export function gitPathspecs(globs: Globs): string[] {
  const paths = globs.include.map((pattern) => pathspec(pattern, false));
  if (paths.length === 0) paths.push(".");
  for (const pattern of globs.exclude) paths.push(pathspec(pattern, true));
  return paths;
}

/** The repository check, once per `Git`: the folder does not move in and out of git while it is open. */
const repositories = new WeakMap<Git, Promise<boolean>>();

function isRepository(git: Git): Promise<boolean> {
  let known = repositories.get(git);
  if (!known) {
    known = git(["rev-parse", "--show-prefix"]).then(
      (out) => out.code === 0,
      () => false,
    );
    repositories.set(git, known);
  }
  return known;
}

function firstError(output: GitOutput, fallback: string): string {
  const line = output.stderr.split("\n").find((l) => l.trim() !== "");
  return (line ?? fallback).replace(/^(fatal|error): /, "");
}

function messageOf(error: unknown): string {
  const err = error as { message?: string; code?: string };
  return err.message ?? err.code ?? String(error);
}

function exactArgs(request: SearchRequest, globs: Globs): string[] {
  const args = ["grep", "-n", "-I", "--column", "--no-color", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  if (request.wholeWord) args.push("-w");
  args.push(request.regex ? "-E" : "-F", "-e", request.query, "--", ...gitPathspecs(globs));
  return args;
}

function fuzzyCandidateArgs(term: string, request: SearchRequest, globs: Globs): string[] {
  const args = ["grep", "-n", "-I", "--column", "--no-color", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  args.push("-E", "-e", fuzzyGrepPattern(term), "--", ...gitPathspecs(globs));
  return args;
}

function fuzzyFileArgs(term: string, request: SearchRequest, globs: Globs): string[] {
  const args = ["grep", "-l", "-I", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  args.push("-E", "-e", fuzzyGrepPattern(term), "--", ...gitPathspecs(globs));
  return args;
}

/**
 * A fuzzy term as a git extended-regexp that keeps every line the matcher
 * could keep: its characters in order, with anything between them. A plain
 * fixed-string grep would miss `CodeView` for `cv`.
 */
export function fuzzyGrepPattern(term: string): string {
  return [...term].map((c) => (/[.*+?^${}()|[\]\\]/.test(c) ? `\\${c}` : c)).join(".*");
}

function optionsOf(request: SearchRequest): SearchOptions {
  return { matchCase: request.matchCase, wholeWord: request.wholeWord, regex: request.regex };
}

/** Reports a finished search, cutting the native "+1" hit that tells there are more. */
function finish(hits: readonly SearchHit[], scanned: number, hooks: SearchHooks): SearchOutcome {
  const capped = hits.length > SEARCH_HIT_LIMIT;
  const shown = capped ? hits.slice(0, SEARCH_HIT_LIMIT) : hits;
  hooks.update({ hits: shown, scanned, done: true, capped });
  return { state: "ok", scanned, capped };
}

function filesIn(hits: readonly SearchHit[]): number {
  return new Set(hits.map((hit) => hit.file)).size;
}

/** Drops the hits of files over the size limit; git saw them, the panel skips them. */
async function withoutLarge(source: SearchSource, hits: readonly SearchHit[]): Promise<SearchHit[]> {
  const small = new Map<string, Promise<boolean>>();
  const kept: SearchHit[] = [];
  for (const hit of hits) {
    let isSmall = small.get(hit.file);
    if (!isSmall) {
      isSmall = source.size(hit.file).then((size) => size !== null && size <= SEARCH_MAX_FILE_BYTES);
      small.set(hit.file, isSmall);
    }
    if (await isSmall) kept.push(hit);
  }
  return kept;
}

/**
 * Searches `source` for `request` and reports results as they come.
 * `hooks.cancelled()` is checked between every read and native call, so a
 * changed query stops the work still running.
 */
export async function searchFolder(
  source: SearchSource,
  request: SearchRequest,
  hooks: SearchHooks,
): Promise<SearchOutcome> {
  if (request.query.trim().length === 0) {
    hooks.update({ hits: [], scanned: 0, done: true, capped: false });
    return { state: "ok", scanned: 0, capped: false };
  }
  const repo = source.git !== null && (await isRepository(source.git));
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  return request.fuzzy ? fuzzySearch(source, request, repo, hooks) : exactSearch(source, request, repo, hooks);
}

async function exactSearch(
  source: SearchSource,
  request: SearchRequest,
  repo: boolean,
  hooks: SearchHooks,
): Promise<SearchOutcome> {
  const globs = parseGlobs(request.globs);
  if (!repo || !source.git) return exactWalk(source, request, globs, hooks);

  let output: GitOutput;
  try {
    output = await source.git(exactArgs(request, globs));
  } catch (error) {
    return { state: "error", message: `Cannot run git: ${messageOf(error)}`, scanned: 0, capped: false };
  }
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  if (output.code === 1) return finish([], 0, hooks);
  if (output.code !== 0) {
    return { state: "error", message: firstError(output, "git grep failed"), scanned: 0, capped: false };
  }
  try {
    const hits = await Search.grepExact(output.stdout, request.query, optionsOf(request), SEARCH_HIT_LIMIT + 1);
    if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
    const kept = await withoutLarge(source, hits);
    return finish(kept, filesIn(kept), hooks);
  } catch (error) {
    return { state: "error", message: messageOf(error), scanned: 0, capped: false };
  }
}

async function exactWalk(
  source: SearchSource,
  request: SearchRequest,
  globs: Globs,
  hooks: SearchHooks,
): Promise<SearchOutcome> {
  const paths = await Search.filterPaths([...(await source.files())], globs.include, globs.exclude);
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  const found: SearchHit[] = [];
  let scanned = 0;
  let capped = false;
  for (let i = 0; i < paths.length; i++) {
    if (hooks.cancelled()) return { state: "cancelled", scanned, capped };
    const text = await source.read(paths[i]);
    if (text === null) continue;
    scanned++;
    const hits = await Search.textExact(text, request.query, optionsOf(request), SEARCH_HIT_LIMIT + 1 - found.length);
    for (const hit of hits) found.push({ ...hit, file: paths[i] });
    if (found.length > SEARCH_HIT_LIMIT) {
      capped = true;
      found.length = SEARCH_HIT_LIMIT + 1;
      break;
    }
    if (i % 20 === 0) hooks.update({ hits: found, scanned, done: false, capped: false });
  }
  return finish(found, scanned, hooks);
}

interface Prefilter {
  term: string;
  none: boolean;
  error: string | null;
}

/**
 * The rarest literal term of a fuzzy query, by the number of files git finds
 * it in: grepping the rarest one leaves the fewest candidate lines to score.
 * A term with no files means no line can match every term.
 */
async function rarestTerm(
  git: Git,
  terms: readonly string[],
  request: SearchRequest,
  globs: Globs,
): Promise<Prefilter> {
  let best = terms[0];
  let bestCount = Infinity;
  for (const term of terms) {
    let output: GitOutput;
    try {
      output = await git(fuzzyFileArgs(term, request, globs));
    } catch (error) {
      return { term: best, none: false, error: `Cannot run git: ${messageOf(error)}` };
    }
    if (output.code === 1) return { term, none: true, error: null };
    if (output.code !== 0) return { term: best, none: false, error: firstError(output, "git grep failed") };
    const count = await Search.grepPathCount(output.stdout);
    if (count < bestCount) {
      best = term;
      bestCount = count;
    }
  }
  return { term: best, none: false, error: null };
}

async function fuzzySearch(
  source: SearchSource,
  request: SearchRequest,
  repo: boolean,
  hooks: SearchHooks,
): Promise<SearchOutcome> {
  if (!repo || !source.git) return fuzzyWalk(source, request, hooks);
  const terms = request.query.split(/\s+/).filter((term) => term.length > 0);
  if (terms.length === 0) return finish([], 0, hooks);
  const globs = parseGlobs(request.globs);
  const prefilter = await rarestTerm(source.git, terms, request, globs);
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  if (prefilter.error) return { state: "error", message: prefilter.error, scanned: 0, capped: false };
  if (prefilter.none) return finish([], 0, hooks);

  let output: GitOutput;
  try {
    output = await source.git(fuzzyCandidateArgs(prefilter.term, request, globs));
  } catch (error) {
    return { state: "error", message: `Cannot run git: ${messageOf(error)}`, scanned: 0, capped: false };
  }
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  if (output.code === 1) return finish([], 0, hooks);
  if (output.code !== 0) return { state: "error", message: firstError(output, "git grep failed"), scanned: 0, capped: false };
  try {
    const hits = await Search.grepFuzzy(output.stdout, request.query, request.matchCase, SEARCH_HIT_LIMIT + 1);
    if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
    const kept = await withoutLarge(source, hits);
    return finish(kept, filesIn(kept), hooks);
  } catch (error) {
    return { state: "error", message: messageOf(error), scanned: 0, capped: false };
  }
}

async function fuzzyWalk(source: SearchSource, request: SearchRequest, hooks: SearchHooks): Promise<SearchOutcome> {
  const globs = parseGlobs(request.globs);
  const paths = await Search.filterPaths([...(await source.files())], globs.include, globs.exclude);
  if (hooks.cancelled()) return { state: "cancelled", scanned: 0, capped: false };
  let found: SearchHit[] = [];
  let scanned = 0;
  for (let i = 0; i < paths.length; i++) {
    if (hooks.cancelled()) return { state: "cancelled", scanned, capped: false };
    const text = await source.read(paths[i]);
    if (text === null) continue;
    scanned++;
    const hits = await Search.textFuzzy(text, request.query, request.matchCase, SEARCH_HIT_LIMIT + 1);
    for (const hit of hits) found.push({ ...hit, file: paths[i] });
    if (found.length > SEARCH_HIT_LIMIT * 2) found = await Search.topHits(found, SEARCH_HIT_LIMIT + 1);
    if (i % 20 === 0 || i === paths.length - 1) {
      found = await Search.topHits(found, SEARCH_HIT_LIMIT + 1);
      const capped = found.length > SEARCH_HIT_LIMIT;
      hooks.update({ hits: capped ? found.slice(0, SEARCH_HIT_LIMIT) : found, scanned, done: false, capped });
    }
  }
  const best = await Search.topHits(found, SEARCH_HIT_LIMIT + 1);
  return finish(best, scanned, hooks);
}

/** The source of an open folder: its `FileIndex` and the files as they are now. */
export function folderSearchSource(root: string, files: FileIndex, git: Git | null): SearchSource {
  return {
    git,
    files: async () => {
      await files.ensureLoaded();
      return files.files();
    },
    read: (relative) => readSearchText(absoluteIn(root, relative)),
    size: async (relative) => {
      try {
        const stats = await fs.stat(absoluteIn(root, relative));
        return stats.isFile() ? stats.size : null;
      } catch {
        return null;
      }
    },
  };
}

/** Reads `file` for a search: no text when it is binary, over 1 MB, or unreadable. */
export async function readSearchText(file: string): Promise<string | null> {
  try {
    const stats = await fs.stat(file);
    if (!stats.isFile() || stats.size > SEARCH_MAX_FILE_BYTES) return null;
    return decodeText(await fs.readFile(file));
  } catch {
    return null;
  }
}
