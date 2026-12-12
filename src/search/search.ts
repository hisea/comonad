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
/** How long a streaming git search waits between result updates, in milliseconds. */
const STREAM_UPDATE_MS = 50;
/**
 * A search reads the file list again when it is this old. The list may be up
 * to five seconds behind: a large file made since the last read may still be
 * searched until the next search refreshes it.
 */
export const SEARCH_INDEX_MAX_AGE_MS = 5_000;
/** How often a streaming git search looks for a cancelled query, in milliseconds. */
const CANCEL_POLL_MS = 25;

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
  /** The files of `paths` at most `SEARCH_MAX_FILE_BYTES` large. */
  small(paths: readonly string[]): Promise<readonly string[]>;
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

/** Pathspecs that keep specific files out, as literals even when their names hold wildcards. */
function excludedFiles(paths: readonly string[]): string[] {
  return paths.map((path) => `:(exclude,literal)${path}`);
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

function exactArgs(request: SearchRequest, globs: Globs, excluded: readonly string[] = []): string[] {
  const args = ["grep", "-n", "-I", "--column", "--no-color", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  if (request.wholeWord) args.push("-w");
  args.push(request.regex ? "-E" : "-F", "-e", request.query, "--", ...gitPathspecs(globs), ...excludedFiles(excluded));
  return args;
}

function fuzzyCandidateArgs(
  term: string,
  request: SearchRequest,
  globs: Globs,
  excluded: readonly string[] = [],
): string[] {
  const args = ["grep", "-n", "-I", "--column", "--no-color", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  args.push("-E", "-e", fuzzyGrepPattern(term), "--", ...gitPathspecs(globs), ...excludedFiles(excluded));
  return args;
}

function fuzzyFileArgs(
  term: string,
  request: SearchRequest,
  globs: Globs,
  excluded: readonly string[] = [],
): string[] {
  const args = ["grep", "-l", "-I", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  args.push("-E", "-e", fuzzyGrepPattern(term), "--", ...gitPathspecs(globs), ...excludedFiles(excluded));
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
  const shown = capped ? hits.slice(0, SEARCH_HIT_LIMIT) : [...hits];
  hooks.update({ hits: shown, scanned, done: true, capped });
  return { state: "ok", scanned, capped };
}

function filesIn(hits: readonly SearchHit[]): number {
  return new Set(hits.map((hit) => hit.file)).size;
}

/** Drops hits whose files are over the size limit (one may have grown since the prefilter). */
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

/** The files of the request's globs that are over the size limit, found before any grep reads them. */
async function largeFiles(
  source: SearchSource,
  globs: Globs,
  hooks: SearchHooks,
): Promise<{ large: string[]; cancelled: boolean }> {
  const paths = await Search.filterPaths([...(await source.files())], globs.include, globs.exclude);
  if (hooks.cancelled()) return { large: [], cancelled: true };
  const small = new Set(await source.small(paths));
  if (hooks.cancelled()) return { large: [], cancelled: true };
  return { large: paths.filter((path) => !small.has(path)), cancelled: false };
}

interface GitRunResult {
  output: GitOutput | null;
  cancelled: boolean;
  error: string | null;
}

/**
 * Runs git to the end, streaming its output to `onStdout` when `Git.stream`
 * is there. Every poll of `hooks.cancelled` that sees a changed query kills
 * the child, so a broad grep does not go on after the user types again.
 */
async function runGit(
  source: SearchSource,
  args: readonly string[],
  hooks: SearchHooks,
  onStdout?: (output: string) => void,
): Promise<GitRunResult> {
  const git = source.git;
  if (!git) return { output: null, cancelled: false, error: "git is not available" };
  if (!git.stream) {
    try {
      const output = await git(args);
      if (hooks.cancelled()) return { output: null, cancelled: true, error: null };
      return { output, cancelled: false, error: null };
    } catch (error) {
      return { output: null, cancelled: false, error: `Cannot run git: ${messageOf(error)}` };
    }
  }
  let stdout = "";
  let stderr = "";
  let poll: ReturnType<typeof setInterval> | undefined;
  try {
    let child;
    try {
      child = await git.stream(args, {
        stdout: (chunk) => {
          stdout += chunk;
          onStdout?.(stdout);
        },
        stderr: (chunk) => {
          stderr += chunk;
        },
      });
    } catch (error) {
      // A host without process streams (a headless test with a recorded git)
      // still runs the command the plain way.
      try {
        const output = await git(args);
        if (hooks.cancelled()) return { output: null, cancelled: true, error: null };
        return { output, cancelled: false, error: null };
      } catch {
        return { output: null, cancelled: false, error: `Cannot run git: ${messageOf(error)}` };
      }
    }
    if (hooks.cancelled()) {
      child.kill();
      return { output: null, cancelled: true, error: null };
    }
    poll = setInterval(() => {
      if (hooks.cancelled()) child.kill();
    }, CANCEL_POLL_MS);
    const exit = await child.done;
    if (poll !== undefined) clearInterval(poll);
    const output = { code: exit.code ?? null, stdout, stderr };
    if (hooks.cancelled()) return { output: null, cancelled: true, error: null };
    return { output, cancelled: false, error: null };
  } catch (error) {
    if (poll !== undefined) clearInterval(poll);
    return { output: null, cancelled: false, error: `Cannot run git: ${messageOf(error)}` };
  }
}

/** Appends exact hits in grep order, keeping the extra hit that says there are more. */
function appendHits(running: readonly SearchHit[], hits: readonly SearchHit[]): readonly SearchHit[] {
  const room = SEARCH_HIT_LIMIT + 1 - running.length;
  if (room <= 0) return running;
  return running.concat(hits.slice(0, room));
}

/** Keeps the best fuzzy hits from the running top-N and a new chunk. */
function mergeFuzzy(running: readonly SearchHit[], hits: readonly SearchHit[]): Promise<readonly SearchHit[]> {
  if (hits.length === 0) return Promise.resolve(running);
  return Search.topHits([...running, ...hits], SEARCH_HIT_LIMIT + 1);
}

type MergeHits = (
  running: readonly SearchHit[],
  hits: readonly SearchHit[],
) => readonly SearchHit[] | Promise<readonly SearchHit[]>;

/**
 * Streams a grep's matches. Each update takes only the complete records after
 * the last one parsed, rather than parsing the whole output again. Parses are
 * coalesced: while one runs, newer output waits for one more pass. Returns
 * the matches of the whole output.
 */
export async function streamHits(
  source: SearchSource,
  args: readonly string[],
  hooks: SearchHooks,
  parse: (output: string) => Promise<readonly SearchHit[]>,
  merge: MergeHits,
): Promise<{ result: GitRunResult; hits: readonly SearchHit[] }> {
  let stdout = "";
  let parsed = 0;
  let running: readonly SearchHit[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let parsing = false;
  let pending = false;

  const parseNew = async () => {
    const end = stdout.lastIndexOf("\n") + 1;
    if (end <= parsed) return;
    const chunk = stdout.slice(parsed, end);
    parsed = end;
    if (hooks.cancelled()) return;
    const hits = await parse(chunk);
    if (hooks.cancelled()) return;
    running = await merge(running, hits);
    hooks.update({
      hits: running.slice(0, SEARCH_HIT_LIMIT),
      scanned: filesIn(running),
      done: false,
      capped: running.length > SEARCH_HIT_LIMIT,
    });
  };

  const pump = async () => {
    if (parsing) {
      pending = true;
      return;
    }
    parsing = true;
    try {
      do {
        pending = false;
        await parseNew();
      } while (pending && !hooks.cancelled());
    } catch (error) {
      console.warn("search stream", error);
    } finally {
      parsing = false;
    }
  };

  const result = await runGit(source, args, hooks, (output) => {
    stdout = output;
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void pump();
    }, STREAM_UPDATE_MS);
  });
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
  }
  if (result.cancelled) return { result, hits: running };
  if (result.output) stdout = result.output.stdout;
  pending = true;
  await pump();
  while (parsing) await new Promise((resolve) => setTimeout(resolve, 0));
  return { result, hits: running };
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

/** What a replace all needs to know of a search before it writes: the files that match, and why none did. */
export interface SearchFiles {
  files: string[];
  /** The search itself failed (an invalid regex, git's error); there are no files then. */
  error: string | null;
}

/**
 * The files `request` matches, for replace all: every matching file, not only
 * the ones whose matches fit the result cap. A repository asks `git grep -l`
 * with the same match case, whole word, regex and globs as the search; outside
 * one, the folder's text files that pass the globs and size limit are returned
 * and the replacement counts their matches. Files over the search's size limit
 * are left out either way.
 */
export async function filesWithMatches(
  source: SearchSource,
  request: SearchRequest,
  hooks: SearchHooks,
): Promise<SearchFiles> {
  const globs = parseGlobs(request.globs);
  const repo = source.git !== null && (await isRepository(source.git));
  if (hooks.cancelled()) return { files: [], error: null };
  if (!repo || !source.git) {
    const paths = await Search.filterPaths([...(await source.files())], globs.include, globs.exclude);
    if (hooks.cancelled()) return { files: [], error: null };
    const small = new Set(await source.small(paths));
    return { files: paths.filter((path) => small.has(path)), error: null };
  }
  const prepared = await largeFiles(source, globs, hooks);
  if (prepared.cancelled) return { files: [], error: null };
  const args = ["grep", "-l", "-I", "-z", "--untracked", "--exclude-standard"];
  if (!request.matchCase) args.push("-i");
  if (request.wholeWord) args.push("-w");
  args.push(request.regex ? "-E" : "-F", "-e", request.query, "--", ...gitPathspecs(globs), ...excludedFiles(prepared.large));
  const run = await runGit(source, args, hooks);
  if (run.cancelled) return { files: [], error: null };
  if (run.error) return { files: [], error: run.error };
  const output = run.output;
  if (!output) return { files: [], error: null };
  if (output.code === 1) return { files: [], error: null };
  if (output.code !== 0) return { files: [], error: firstError(output, "git grep failed") };
  return { files: await Search.grepPaths(output.stdout), error: null };
}

async function exactSearch(
  source: SearchSource,
  request: SearchRequest,
  repo: boolean,
  hooks: SearchHooks,
): Promise<SearchOutcome> {
  const globs = parseGlobs(request.globs);
  if (!repo || !source.git) return exactWalk(source, request, globs, hooks);

  // Leave oversized files out before any grep reads their contents. The
  // streaming grep is the first content read and starts reporting at once.
  const prepared = await largeFiles(source, globs, hooks);
  if (prepared.cancelled) return { state: "cancelled", scanned: 0, capped: false };
  const large = prepared.large;
  const streamed = await streamHits(
    source,
    exactArgs(request, globs, large),
    hooks,
    (output) => Search.grepExact(output, request.query, optionsOf(request), SEARCH_HIT_LIMIT + 1),
    appendHits,
  );
  if (streamed.result.cancelled) return { state: "cancelled", scanned: 0, capped: false };
  if (streamed.result.error) return { state: "error", message: streamed.result.error, scanned: 0, capped: false };
  const output = streamed.result.output;
  if (!output) return { state: "cancelled", scanned: 0, capped: false };
  if (output.code === 1) return finish([], 0, hooks);
  if (output.code !== 0) {
    return { state: "error", message: firstError(output, "git grep failed"), scanned: 0, capped: false };
  }
  const kept = await withoutLarge(source, streamed.hits);
  return finish(kept, filesIn(kept), hooks);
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
    if (i % 20 === 0) hooks.update({ hits: [...found], scanned, done: false, capped: false });
  }
  return finish(found, scanned, hooks);
}

interface Prefilter {
  term: string;
  paths: string[];
  none: boolean;
  cancelled: boolean;
  error: string | null;
}

/**
 * The rarest literal term of a fuzzy query, by the number of files git finds
 * it in: grepping the rarest one leaves the fewest candidate lines to score.
 * A term with no files means no line can match every term. Its files are kept
 * so the large ones can be left out before the detailed grep.
 */
async function rarestTerm(
  source: SearchSource,
  terms: readonly string[],
  request: SearchRequest,
  globs: Globs,
  large: readonly string[],
  hooks: SearchHooks,
): Promise<Prefilter> {
  let best = terms[0];
  let bestCount = Infinity;
  let bestPaths: string[] = [];
  for (const term of terms) {
    const result = await runGit(source, fuzzyFileArgs(term, request, globs, large), hooks);
    if (result.cancelled) return { term: best, paths: bestPaths, none: false, cancelled: true, error: null };
    if (result.error) return { term: best, paths: bestPaths, none: false, cancelled: false, error: result.error };
    const output = result.output;
    if (!output) return { term: best, paths: bestPaths, none: false, cancelled: true, error: null };
    if (output.code === 1) return { term, paths: [], none: true, cancelled: false, error: null };
    if (output.code !== 0) {
      return {
        term: best,
        paths: bestPaths,
        none: false,
        cancelled: false,
        error: firstError(output, "git grep failed"),
      };
    }
    const paths = await Search.grepPaths(output.stdout);
    if (paths.length < bestCount) {
      best = term;
      bestCount = paths.length;
      bestPaths = paths;
    }
  }
  return { term: best, paths: bestPaths, none: false, cancelled: false, error: null };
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
  // Leave oversized files out before the prefilter greps any contents.
  const prepared = await largeFiles(source, globs, hooks);
  if (prepared.cancelled) return { state: "cancelled", scanned: 0, capped: false };
  const large = prepared.large;
  const prefilter = await rarestTerm(source, terms, request, globs, large, hooks);
  if (prefilter.cancelled) return { state: "cancelled", scanned: 0, capped: false };
  if (prefilter.error) return { state: "error", message: prefilter.error, scanned: 0, capped: false };
  if (prefilter.none) return finish([], 0, hooks);

  const streamed = await streamHits(
    source,
    fuzzyCandidateArgs(prefilter.term, request, globs, large),
    hooks,
    (output) => Search.grepFuzzy(output, request.query, request.matchCase, SEARCH_HIT_LIMIT + 1),
    mergeFuzzy,
  );
  if (streamed.result.cancelled) return { state: "cancelled", scanned: 0, capped: false };
  if (streamed.result.error) return { state: "error", message: streamed.result.error, scanned: 0, capped: false };
  const output = streamed.result.output;
  if (!output) return { state: "cancelled", scanned: 0, capped: false };
  if (output.code === 1) return finish([], 0, hooks);
  if (output.code !== 0) {
    return { state: "error", message: firstError(output, "git grep failed"), scanned: 0, capped: false };
  }
  return finish(streamed.hits, filesIn(streamed.hits), hooks);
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
      await files.refreshIfOlderThan(SEARCH_INDEX_MAX_AGE_MS);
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
    small: (paths) => Search.smallPaths(root, [...paths], SEARCH_MAX_FILE_BYTES),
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
