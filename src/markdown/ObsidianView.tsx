// The views of Obsidian's blocks: callouts, embedded notes and embedded
// files. They are what `obsidian.ts` leaves as custom nodes for `TextView`'s
// `renderCustom`. Reading only: an embed reads the note it shows and never
// writes it.

import { computed, signal, Text, token, View, type JSX } from "nsh";
import { TextView } from "nsh/base";
import type {
  TextViewBlock,
  TextViewClasses,
  TextViewCodeBlock,
  TextViewCustomNode,
  TextViewDocument,
  TextViewImage,
  TextViewInline,
  TextViewStyles,
} from "nsh/base";
import { splitMarkdown, type MdBlock } from "./blocks";
import { MERMAID_EXTENSION } from "./diagrams";
import { resolveImages } from "./links";
import {
  CALLOUT,
  calloutKind,
  FILE_EMBED,
  headingSlug,
  inlineText,
  NOTE_EMBED,
  OBSIDIAN_EXTENSIONS,
  obsidianDocument,
  stripObsidian,
  type CalloutKind,
} from "./obsidian";
import { BOXED_TABLE, boxTables, TableScroll, tableStyles } from "./TableScroll";
import type { VaultState } from "./vault";
/** What the app gives an Obsidian custom node: where links go and how a body is drawn. */
export interface ObsidianUi {
  classes: TextViewClasses;
  styles: TextViewStyles;
  vault: VaultState;
  /** The note the blocks are in. */
  file: string;
  /** The note is shown, then go to its heading or block. */
  onOpenNote: (path: string, anchor: string | null) => void;
  onLinkPress: (url: string) => void;
  onImagePress: (image: TextViewImage) => void;
  onNotice: (text: string) => void;
  renderCodeBlock?: (value: TextViewCodeBlock) => JSX.Element;
  /** How many notes deep this body is embedded (0 for the open note). */
  depth: number;
  /** The notes this one is embedded in: a cycle stops here. */
  seen: readonly string[];
}

/** The color of a callout's side and label, from the theme's tokens. */
const CALLOUT_COLORS: Record<CalloutKind, "chart-1" | "chart-2" | "chart-3" | "chart-4" | "destructive" | "muted-foreground"> = {
  note: "chart-1",
  abstract: "chart-2",
  info: "chart-2",
  todo: "chart-3",
  tip: "chart-3",
  success: "chart-2",
  question: "chart-2",
  warning: "chart-4",
  failure: "destructive",
  danger: "destructive",
  bug: "destructive",
  example: "chart-2",
  quote: "muted-foreground",
};

/** The glyph a callout shows before its name. */
const CALLOUT_ICONS: Record<CalloutKind, string> = {
  note: "◆",
  abstract: "▤",
  info: "ℹ",
  todo: "☐",
  tip: "✦",
  success: "✓",
  question: "?",
  warning: "⚠",
  failure: "✕",
  danger: "⚡",
  bug: "✱",
  example: "≡",
  quote: "❝",
};

/** The name Obsidian gives a callout without a title. */
function calloutLabel(type: string): string {
  const kind = calloutKind(type);
  if (kind !== "note" || type.toLowerCase() === "note") {
    return kind.charAt(0).toUpperCase() + kind.slice(1);
  }
  return "Note";
}

/** A document of Obsidian blocks, drawn by `TextView` with the app's extensions. */
export function ObsidianBody(props: { doc: TextViewDocument; ui: ObsidianUi; testID?: string }) {
  return (
    <TextView
      testID={props.testID}
      document={boxTables(props.doc)}
      renderCustom={(node) => obsidianCustom(props.ui, node)}
      renderCodeBlock={props.ui.renderCodeBlock}
      classes={props.ui.classes}
      styles={props.ui.styles}
      onLinkPress={(e) => props.ui.onLinkPress(e.url)}
      onImagePress={(e) => props.ui.onImagePress(e.image)}
    />
  );
}

/** One custom node of an Obsidian document. */
export function obsidianCustom(ui: ObsidianUi, node: TextViewCustomNode): JSX.Element {
  switch (node.name) {
    case BOXED_TABLE:
      return <NestedTable node={node} ui={ui} />;
    case CALLOUT:
      return <Callout node={node} ui={ui} />;
    case NOTE_EMBED:
      return <NoteEmbed node={node} ui={ui} />;
    case FILE_EMBED:
      return <MissingEmbed node={node} ui={ui} />;
    default:
      if (node.content) return <ObsidianBody doc={{ blocks: [{ type: "paragraph", content: node.content }] }} ui={ui} />;
      if (node.children) return <ObsidianBody doc={{ blocks: node.children }} ui={ui} />;
      return <Text>{node.text ?? ""}</Text>;
  }
}

/** A table nested in another block, with columns sized for it and a scroll of its own. */
function NestedTable(props: { node: TextViewCustomNode; ui: ObsidianUi }) {
  const doc = (): TextViewDocument => ({ blocks: [props.node.data as TextViewBlock] });
  return (
    <TableScroll testID="md-nested-table-scroll">
      <TextView
        testID="md-nested-table"
        document={doc()}
        renderCustom={(node) => obsidianCustom(props.ui, node)}
        classes={props.ui.classes}
        styles={tableStyles(doc(), props.ui.styles, true)}
        tableScrollbar={false}
        onLinkPress={(e) => props.ui.onLinkPress(e.url)}
        onImagePress={(e) => props.ui.onImagePress(e.image)}
      />
    </TableScroll>
  );
}

/** A callout: a quiet framed box, its kind's color on its side and name. */
function Callout(props: { node: TextViewCustomNode; ui: ObsidianUi }) {
  const attributes = props.node.attributes ?? {};
  const type = attributes.type ?? attributes.kind ?? "note";
  const kind = calloutKind(type);
  const open = signal(attributes.fold !== "closed");
  const children = props.node.children ?? [];
  const hasTitle = attributes.title === "1";
  const title = hasTitle ? children[0] : null;
  const body = hasTitle ? children.slice(1) : children;
  const label = calloutLabel(type);
  const color = token(CALLOUT_COLORS[kind]);
  return (
    <View
      testID="obsidian-callout"
      class="my-2 rounded-md border border-border bg-muted/30 border-l-4 py-1.5 pl-3 pr-2"
      style={{ borderLeftColor: color }}
    >
      <View class="flex-row items-center gap-2" onPress={() => open.update((v) => !v)}>
        <Text class="text-(length:--text-sm) font-semibold" style={{ color }}>
          {`${CALLOUT_ICONS[kind]} ${label}`}
        </Text>
        <If when={title}>
          <Text class="flex-1 text-(length:--text-sm) font-semibold text-foreground">
            {title && title.type === "paragraph" ? inlineText(title.content) : ""}
          </Text>
        </If>
        <Text class="ml-auto text-(length:--text-xs) text-muted-foreground">{open() ? "▾" : "▸"}</Text>
      </View>
      <If when={open() && body.length > 0}>
        <View class="pt-1">
          <ObsidianBody doc={{ blocks: body }} ui={props.ui} />
        </View>
      </If>
    </View>
  );
}

/** A note shown inside another: a quiet framed box with its name as a link. */
function NoteEmbed(props: { node: TextViewCustomNode; ui: ObsidianUi }) {
  const attributes = props.node.attributes ?? {};
  const path = attributes.path ?? "";
  const anchor = attributes.anchor && attributes.anchor !== "" ? attributes.anchor : null;
  const shown = attributes.name || path.split("/").pop() || "note";
  const circular = props.ui.seen.includes(path);
  const tooDeep = props.ui.depth >= 3;
  const known = props.ui.vault.text(path);
  const loaded = signal<string | null>(known);
  if (known === null && !circular && !tooDeep) {
    void props.ui.vault.load(path).then((text) => {
      if (text !== null) loaded.set(text);
    });
  }

  const open = () => props.ui.onOpenNote(path, anchor);
  const doc = computed(() => {
    const text = loaded();
    if (text === null) return null;
    return embedDocument(text, path, anchor, props.ui);
  });

  return (
    <View
      testID="obsidian-note-embed"
      class="my-2 rounded-md border border-border bg-muted/20 px-3 py-2"
    >
      <View class="flex-row items-center gap-2">
        <Text class="text-(length:--text-sm) text-muted-foreground">{"↪ "}</Text>
        <Text class="text-(length:--text-sm) text-blue-600 dark:text-blue-400" onPress={open}>
          {shown}
        </Text>
      </View>
      <If when={circular}>
        <Text class="pt-1 text-(length:--text-sm) text-muted-foreground">
          {"This embed would contain itself."}
        </Text>
      </If>
      <If when={tooDeep}>
        <Text class="pt-1 text-(length:--text-sm) text-muted-foreground">
          {"Too many embedded notes deep."}
        </Text>
      </If>
      <If when={doc()}>
        {(body) => (
          <ObsidianBody
            doc={body()!}
            ui={{ ...props.ui, depth: props.ui.depth + 1, seen: [...props.ui.seen, path], file: path }}
          />
        )}
      </If>
    </View>
  );
}

/** The embed of a file that is not there: its name, dimmed, with a notice on a press. */
function MissingEmbed(props: { node: TextViewCustomNode; ui: ObsidianUi }) {
  const attributes = props.node.attributes ?? {};
  const name = attributes.name || props.node.text || "file";
  return (
    <Text
      class="text-muted-foreground"
      onPress={() => props.ui.onNotice(`No file named ${name} in this vault`)}
    >
      {name}
    </Text>
  );
}

/** The blocks of an embedded note (or the section its anchor names). */
function embedDocument(text: string, file: string, anchor: string | null, ui: ObsidianUi): TextViewDocument {
  const stripped = stripObsidian(text);
  const blocks = splitMarkdown(stripped);
  const chosen = (anchor ? section(blocks, text, anchor) : blocks).filter((b) => b.kind !== "frontMatter");
  if (chosen.length === 0) return { blocks: [] };
  const source = chosen.map((b) => b.source).join("\n\n");
  const parsed = TextView.parse(source, { math: true }, [MERMAID_EXTENSION, ...OBSIDIAN_EXTENSIONS]);
  const images = resolveImages(parsed, file, ui.vault.root);
  return obsidianDocument(images, { vault: ui.vault, file });
}

/** The blocks `anchor` names in `text`: a heading's section, or a block with an id. */
function section(blocks: readonly MdBlock[], text: string, anchor: string): readonly MdBlock[] {
  if (anchor.startsWith("^")) {
    const id = anchor.slice(1);
    const at = text
      .split("\n")
      .findIndex((line) => new RegExp(`(?:^|\\s)\\^${escapeRegExp(id)}\\s*$`).test(line));
    if (at >= 0) {
      const block = blocks.find((b) => b.startLine <= at && b.endLine >= at);
      return block ? [block] : [];
    }
    return [];
  }
  const want = normalizeHeading(anchor);
  const start = blocks.findIndex(
    (b) => b.kind === "heading" && (normalizeHeading(b.source) === want || headingSlug(b.source.replace(/^#+\s*/, "")) === headingSlug(anchor)),
  );
  if (start < 0) return [];
  const level = headingLevel(blocks[start].source);
  let end = blocks.length;
  for (let i = start + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "heading" && headingLevel(b.source) <= level) {
      end = i;
      break;
    }
  }
  return blocks.slice(start, end);
}

function headingLevel(source: string): number {
  const m = /^ {0,3}(#{1,6})/.exec(source);
  return m ? m[1].length : 7;
}

function normalizeHeading(text: string): string {
  return text
    .replace(/^#+\s*/, "")
    .replace(/\s*#+\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Re-exported for the view: the inline text of a node. */
export type { TextViewInline };
