// A note's properties: the YAML front matter at its top, read as a compact
// table of the values Obsidian keeps there (text, lists, links, dates,
// checkboxes, tags). A block that does not parse as those properties shows as
// it is written. Reading only.

import fs from "fs/promises";
import { signal, Text, View, type JSX } from "nsh";
import { TextView } from "nsh/base";
import { isVaultFolder } from "./title";
import type { VaultState } from "./vault";

/** What a property's value is. */
type ValueKind = "text" | "list" | "bool" | "tags" | "links" | "date";

/** One property of the front matter. */
export interface Property {
  key: string;
  kind: ValueKind;
  values: string[];
  /** A checkbox's state. */
  checked?: boolean;
}

/** The YAML `source` (`---` … `---`) as properties, or `null` when it is not that. */
export function parseProperties(source: string): Property[] | null {
  const lines = source.split("\n");
  const open = lines[0]?.trimEnd();
  if (open !== "---" && open !== "+++") return null;
  const close = open;
  const props: Property[] = [];
  let i = 1;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trimEnd();
    if (trimmed === close || (close === "---" && trimmed === "...")) {
      // The rest is not front matter; only a blank after it is allowed.
      for (let k = i + 1; k < lines.length; k++) if (lines[k].trim() !== "") return null;
      return props;
    }
    if (trimmed.trim() === "" || trimmed.trimStart().startsWith("#")) {
      i++;
      continue;
    }
    if (/^[ \t]/.test(line)) return null;
    const colon = line.indexOf(":");
    if (colon <= 0) return null;
    const key = line.slice(0, colon).trim();
    if (key === "" || line.slice(colon + 1).startsWith(":")) return null;
    const rest = line.slice(colon + 1).trim();
    if (rest === "") {
      const values: string[] = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const item = lines[j];
        if (item.trim() === close) break;
        if (item.trim() === "") continue;
        // A key without indentation ends the list, and the outer loop reads it.
        if (!/^[ \t]/.test(item) && !/^-(?:[ \t]|$)/.test(item)) break;
        const m = /^[ \t]*-[ \t]+(.*)$/.exec(item);
        if (!m) return null;
        const value = scalar(m[1]);
        if (value === null) return null;
        values.push(value);
      }
      if (values.length) props.push({ key, kind: listKind(key), values });
      else props.push({ key, kind: "text", values: [""] });
      i = j;
      continue;
    }
    if (rest.startsWith("[")) {
      if (!rest.endsWith("]")) return null;
      const inner = rest.slice(1, -1).trim();
      const values = inner === "" ? [] : splitList(inner);
      if (values === null) return null;
      props.push({ key, kind: listKind(key), values });
      i++;
      continue;
    }
    if (rest.startsWith("{") || rest.startsWith("&") || rest.startsWith("*")) return null;
    const value = scalar(rest);
    if (value === null) return null;
    props.push(...valueProperty(key, value));
    i++;
  }
  // An opening fence with no close is not front matter.
  return null;
}

/** A quoted or plain scalar, or `null` when it is not closed. */
function scalar(text: string): string | null {
  const s = text.trim();
  if (s.startsWith('"')) {
    if (!s.endsWith('"') || s.length < 2) return null;
    return s.slice(1, -1).replace(/\\"/g, '"');
  }
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) return null;
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

/** The items of an inline YAML list, or `null` when one is not closed. */
function splitList(text: string): string[] | null {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== "\\") quote = null;
      current += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
      continue;
    }
    if (c === ",") {
      const value = scalar(current);
      if (value === null) return null;
      out.push(value);
      current = "";
      continue;
    }
    current += c;
  }
  if (quote) return null;
  const value = scalar(current);
  if (value === null) return null;
  if (value !== "" || out.length > 0) out.push(value);
  return out;
}

/** A list's kind: tags when the key is `tags` or `tag`. */
function listKind(key: string): ValueKind {
  return key.toLowerCase() === "tags" || key.toLowerCase() === "tag" ? "tags" : "list";
}

/** How a property's value reads: tags, a checkbox, links, a date, or text. */
function valueProperty(key: string, value: string): Property[] {
  const lower = value.toLowerCase();
  if (lower === "true" || lower === "false") {
    return [{ key, kind: "bool", values: [value], checked: lower === "true" }];
  }
  if (key.toLowerCase() === "tags" || key.toLowerCase() === "tag") {
    return [{ key, kind: "tags", values: value.split(/[,\s]+/).filter(Boolean) }];
  }
  if (containsLink(value)) return [{ key, kind: "links", values: splitLinks(value) }];
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return [{ key, kind: "date", values: [value] }];
  return [{ key, kind: "text", values: [value] }];
}

/** Whether `value` has a wikilink or a Markdown link. */
function containsLink(value: string): boolean {
  return /\[\[[^\]]+\]\]/.test(value) || /\[[^\]]+\]\([^)]+\)/.test(value);
}

/** A value's links and text between them, in order. */
function splitLinks(value: string): string[] {
  const out: string[] = [];
  const re = /\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)/g;
  let last = 0;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m.index > last) out.push(value.slice(last, m.index));
    out.push(m[0]);
    last = m.index + m[0].length;
  }
  if (last < value.length) out.push(value.slice(last));
  return out.filter((s) => s !== "");
}

/**
 * The text a copy of the whole properties block has, as `Properties` draws it
 * for a folder that is not a vault: rows a line apart, a row's texts apart by a
 * tab. Front matter that does not parse is shown, and copied, as written.
 */
export function propertiesText(source: string): string {
  const parsed = parseProperties(source);
  if (!parsed) return source.split("\n").slice(1, -1).join("\n");
  const shown = (p: Property, value: string) => {
    if (p.kind === "tags") return value.startsWith("#") ? value : `#${value}`;
    const wiki = /^\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]$/.exec(value);
    if (wiki) return wiki[3] ?? (wiki[2] ? `${wiki[1]}#${wiki[2]}` : wiki[1]);
    return /^\[([^\]]+)\]\(([^)]+)\)$/.exec(value)?.[1] ?? value;
  };
  const rows = parsed.map((p) => {
    if (p.kind === "bool") return `${p.key}\t${p.checked ? "☑" : "☐"}`;
    const values = p.kind === "tags" || p.kind === "links" ? p.values.map((v) => shown(p, v)) : [p.values.join(", ")];
    return [p.key, ...values].join("\t");
  });
  return rows.length ? ["PROPERTIES\t▾", ...rows].join("\n") : "";
}

/** A note's properties, collapsible, or the raw block when they do not parse. */
export function Properties(props: {
  source: string;
  vault: VaultState;
  file: string;
  onOpenNote: (path: string, anchor: string | null) => void;
  onOpenTag: (tag: string) => void;
  onNotice: (text: string) => void;
}) {
  const parsed = parseProperties(props.source);
  const open = signal(true);
  // A property's links follow the vault index as it loads and changes.
  props.vault.version();
  if (!parsed) {
    return (
      <View testID="md-properties-raw" class="pb-4">
        <TextView
          document={{ blocks: [{ type: "codeBlock", language: "yaml", code: props.source.split("\n").slice(1, -1).join("\n") }] }}
        />
      </View>
    );
  }
  if (parsed.length === 0) return null;
  if (isVaultFolder(props.vault.root)) return <PropertyRow parsed={parsed} of={props} />;
  return (
    <View testID="md-properties" class="pb-4">
      <View
        class="flex-row items-center gap-2 border-b border-border pb-1"
        onPress={() => open.update((v) => !v)}
      >
        <Text class="text-(length:--text-xs) font-semibold tracking-wide text-muted-foreground">
          {"PROPERTIES"}
        </Text>
        <Text class="ml-auto text-(length:--text-xs) text-muted-foreground">{open() ? "▾" : "▸"}</Text>
      </View>
      <If when={open()}>
        <View class="pt-1">
          <Each of={parsed}>
            {(p) => (
              <View class="flex-row items-start gap-2 py-0.5">
                <Text class="w-28 shrink-0 text-(length:--text-sm) text-muted-foreground">{p().key}</Text>
                <View class="flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-1">
                  {values(p(), props)}
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/**
 * A vault note's properties as one row of quiet tags, with when the note was
 * last written; a press on the row shows the front matter as it is written.
 */
function PropertyRow(props: { parsed: Property[]; of: Parameters<typeof Properties>[0] }) {
  const raw = signal(false);
  const updated = signal("");
  void fs.stat(props.of.file).then(
    (s) => {
      const at = new Date(s.mtimeMs);
      updated.set(`Updated ${at.getDate()} ${MONTHS[at.getMonth()]}`);
    },
    () => {},
  );
  const quiet = "text-(length:--text-xs) leading-[1.3333] text-muted-foreground";
  return (
    <View testID="md-properties" class="pb-3.5">
      <View
        testID="md-properties-row"
        accessibilityLabel="Properties: show the front matter"
        class="flex-row flex-wrap items-center gap-x-3 gap-y-1"
        onPress={() => raw.update((v) => !v)}
      >
        <Each of={props.parsed}>
          {(p) => (
            <If
              when={p().kind === "tags"}
              else={
                <View class="flex-row items-center gap-1">
                  <Text class={quiet}>{p().key}</Text>
                  {values(p(), props.of)}
                </View>
              }
            >
              <Each of={p().values}>
                {(tag) => (
                  <Text class={quiet} onPress={() => props.of.onOpenTag(tag().startsWith("#") ? tag().slice(1) : tag())}>
                    {tag().startsWith("#") ? tag() : `#${tag()}`}
                  </Text>
                )}
              </Each>
            </If>
          )}
        </Each>
        <Text class={quiet}>{updated()}</Text>
      </View>
      <If when={raw()}>
        <View testID="md-properties-source" class="pt-2">
          <TextView
            document={{ blocks: [{ type: "codeBlock", language: "yaml", code: props.of.source.split("\n").slice(1, -1).join("\n") }] }}
          />
        </View>
      </If>
    </View>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function values(p: Property, props: Parameters<typeof Properties>[0]): JSX.Element {
  if (p.kind === "bool") {
    return <Text class="text-(length:--text-sm) text-foreground">{p.checked ? "☑" : "☐"}</Text>;
  }
  if (p.kind === "tags") {
    return (
      <Each of={p.values}>
        {(tag) => (
          <Text
            class="rounded-sm bg-muted px-1.5 py-0.5 text-(length:--text-xs) text-foreground"
            onPress={() => props.onOpenTag(tag().startsWith("#") ? tag().slice(1) : tag())}
          >
            {tag().startsWith("#") ? tag() : `#${tag()}`}
          </Text>
        )}
      </Each>
    );
  }
  if (p.kind === "links") {
    return (
      <Each of={p.values}>
        {(value) => <LinkValue value={value()} vault={props.vault} file={props.file} props={props} />}
      </Each>
    );
  }
  const joined = p.values.join(", ");
  return (
    <Text class={`text-(length:--text-sm) ${p.kind === "date" ? "text-muted-foreground" : "text-foreground"}`}>
      {joined}
    </Text>
  );
}

function LinkValue(props: {
  value: string;
  vault: VaultState;
  file: string;
  props: Parameters<typeof Properties>[0];
}) {
  const wiki = /^\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]$/.exec(props.value);
  if (wiki) {
    const target = props.vault.resolve(wiki[1], wiki[2] ?? null, props.file);
    const shown = wiki[3] ?? (wiki[2] ? `${wiki[1]}#${wiki[2]}` : wiki[1]);
    return (
      <Text
        class={`text-(length:--text-sm) ${target.path ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground"}`}
        onPress={() =>
          target.path
            ? props.props.onOpenNote(target.path, target.anchor)
            : props.props.onNotice(`No note named ${wiki[1]}`)
        }
      >
        {shown}
      </Text>
    );
  }
  const md = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(props.value);
  if (md) {
    return (
      <Text class="text-(length:--text-sm) text-blue-600 dark:text-blue-400">{md[1]}</Text>
    );
  }
  return <Text class="text-(length:--text-sm) text-foreground">{props.value}</Text>;
}
