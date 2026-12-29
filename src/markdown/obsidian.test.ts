import { expect } from "nsh/test";
import { TextView, type TextViewDocument, type TextViewInline } from "nsh/base";
import {
  CALLOUT,
  calloutKind,
  calloutSource,
  headingSlug,
  MISSING_SCHEME,
  NOTE_EMBED,
  NOTE_SCHEME,
  obsidianDocument,
  OBSIDIAN_EXTENSIONS,
  stripObsidian,
  TAG_SCHEME,
  taskStatusSource,
  type ObsidianContext,
} from "./obsidian";
import type { VaultState } from "./vault";
import { test, bestOf, expectWithinBudget } from "../testing/testing";

/** A vault that knows `notes` by their exact name, for the transforms. */
function fakeVault(notes: Record<string, string>): VaultState {
  return {
    root: "/vault",
    vault: true,
    attachmentFolder: "attachments",
    version: () => 1,
    ready: async () => {},
    indexId: () => "",
    suggest: async () => [],
    anchors: async () => [],
    linkCount: async () => 0,
    renameLinks: async () => ({ files: 0, links: 0 }),
    prepareRenameLinks: async () => ({ id: "", files: 0, links: 0 }),
    applyRenameLinks: async () => ({ files: 0, links: 0 }),
    discardRenameLinks: () => {},
    resolve(name, anchor) {
      const path = notes[name];
      return { path: path ?? null, anchor, name, note: true };
    },
    resolveAttachment(name) {
      const path = notes[name];
      return { path: path ?? null, anchor: null, name, note: false };
    },
    backlinks: async () => [],
    unlinked: async () => [],
    outgoing: async () => [],
    text: () => null,
    load: async () => null,
    refresh: () => {},
    pauseRefresh: () => {},
    resumeRefresh: () => {},
    dispose: () => {},
    release: () => {},
  };
}

function parse(source: string, ctx: ObsidianContext): TextViewDocument {
  return obsidianDocument(
    TextView.parse(stripObsidian(source), { math: true }, OBSIDIAN_EXTENSIONS),
    ctx,
  );
}

function customNodes(doc: TextViewDocument): { name: string; attributes?: Record<string, string>; children?: unknown }[] {
  const out: { name: string; attributes?: Record<string, string>; children?: unknown }[] = [];
  const inlines = (nodes: readonly TextViewInline[]) => {
    for (const node of nodes) {
      if (node.type === "custom") out.push(node);
      if ("content" in node && Array.isArray(node.content)) inlines(node.content);
    }
  };
  const blocks = (nodes: typeof doc.blocks) => {
    for (const block of nodes) {
      if (block.type === "custom") out.push(block);
      if (block.type === "paragraph" || block.type === "heading") inlines(block.content);
      if (block.type === "blockquote") blocks(block.children);
      if (block.type === "list") for (const item of block.items) blocks(item.children);
      if (block.type === "custom" && block.children) blocks(block.children);
    }
  };
  blocks(doc.blocks);
  return out;
}

test("comments and block ids are hidden in place, keeping every offset and line", () => {
  const source = "A %%hidden%% word.\n\nA %%multi\nline%% end.\n\n`%%code%%` and\n\n```\n%%fenced%% ^id\n```\n\nA line ^block-id";
  const stripped = stripObsidian(source);
  expect(stripped.length).toBe(source.length);
  expect(stripped.split("\n").length).toBe(source.split("\n").length);
  expect(stripped).not.toContain("hidden");
  expect(stripped).not.toContain("multi");
  expect(stripped).not.toContain("block-id");
  // Inline and fenced code keep their text.
  expect(stripped).toContain("`%%code%%`");
  expect(stripped).toContain("%%fenced%% ^id");
  // Everything else is where it was.
  expect(stripped.startsWith("A ")).toBe(true);
  expect(stripped.trimEnd().endsWith("A line")).toBe(true);
});

test("every Obsidian callout type and alias becomes a callout of its kind", () => {
  const types: [string, string][] = [
    ["note", "note"],
    ["abstract", "abstract"],
    ["summary", "abstract"],
    ["tldr", "abstract"],
    ["info", "info"],
    ["todo", "todo"],
    ["tip", "tip"],
    ["hint", "tip"],
    ["important", "tip"],
    ["success", "success"],
    ["check", "success"],
    ["done", "success"],
    ["question", "question"],
    ["help", "question"],
    ["faq", "question"],
    ["warning", "warning"],
    ["caution", "warning"],
    ["attention", "warning"],
    ["failure", "failure"],
    ["fail", "failure"],
    ["missing", "failure"],
    ["danger", "danger"],
    ["error", "danger"],
    ["bug", "bug"],
    ["example", "example"],
    ["quote", "quote"],
    ["cite", "quote"],
    ["unknown", "note"],
  ];
  for (const [written, kind] of types) expect(calloutKind(written)).toBe(kind);

  const source = types.map(([type]) => `> [!${type}] A ${type}\n> Body of ${type}`).join("\n\n");
  const transformed = calloutSource(source);
  expect(transformed).toContain(":::callout{kind=warning");
  expect(transformed).toContain("kind=abstract");
  expect(transformed).toContain("kind=note");
  const doc = TextView.parse(transformed, { math: true }, OBSIDIAN_EXTENSIONS);
  const calls = customNodes(doc).filter((n) => n.name === CALLOUT);
  expect(calls.length).toBe(types.length);
  for (let i = 0; i < types.length; i++) {
    expect(calls[i].attributes?.kind).toBe(types[i][1]);
    expect(calls[i].attributes?.type).toBe(types[i][0]);
  }
});

test("callouts fold with -, open with +, carry a title, and nest", () => {
  const source = [
    "> [!warning]- Folded",
    "> This body is closed at first.",
    "",
    "> [!tip]+ Open",
    "> This body starts open.",
    "",
    "> [!note] Outer",
    "> Outer body.",
    "> > [!tip] Inner",
    "> > Inner body.",
    "> > > [!warning] Deepest",
    "> > > Deepest body.",
  ].join("\n");
  const transformed = calloutSource(source);
  expect(transformed).toContain("fold=closed");
  expect(transformed).toContain("fold=open");
  expect(transformed).toContain("title=1");
  const doc = TextView.parse(transformed, { math: true }, OBSIDIAN_EXTENSIONS);
  const calls = customNodes(doc).filter((n) => n.name === CALLOUT);
  expect(calls.length).toBeGreaterThanOrEqual(3);
  expect(calls[0].attributes?.fold).toBe("closed");
  expect(calls[1].attributes?.fold).toBe("open");
  const outer = calls.find((c) => c.attributes?.type === "note");
  expect(outer).toBeTruthy();
  const nested = customNodes({ blocks: (outer!.children ?? []) as never[] } as TextViewDocument).filter(
    (n) => n.name === CALLOUT,
  );
  expect(nested.length).toBeGreaterThanOrEqual(1);
});

test("wikilinks resolve to links, aliases show, and a missing note is dimmed", () => {
  const ctx: ObsidianContext = {
    vault: fakeVault({ "Note": "/vault/Note.md", "folder/Note": "/vault/folder/Note.md" }),
    file: "/vault/Home.md",
  };
  const doc = parse("[[Note]] [[Note|an alias]] [[folder/Note]] [[Missing Note]] [[Note#Heading]] [[#Local]] [[Note#^block]]", ctx);
  const links: TextViewInline[] = [];
  const walk = (nodes: readonly TextViewInline[]) => {
    for (const node of nodes) {
      if (node.type === "link") links.push(node);
      if ("content" in node && Array.isArray(node.content)) walk(node.content);
    }
  };
  walk((doc.blocks[0] as { content: TextViewInline[] }).content);
  expect(links.map((l) => (l.type === "link" ? l.url : ""))).toEqual([
    `${NOTE_SCHEME}${encodeURIComponent("/vault/Note.md")}`,
    `${NOTE_SCHEME}${encodeURIComponent("/vault/Note.md")}`,
    `${NOTE_SCHEME}${encodeURIComponent("/vault/folder/Note.md")}`,
    `${MISSING_SCHEME}Missing Note`,
    `${NOTE_SCHEME}${encodeURIComponent("/vault/Note.md")}#Heading`,
    `${MISSING_SCHEME}Local`,
    `${NOTE_SCHEME}${encodeURIComponent("/vault/Note.md")}#%5Eblock`,
  ]);
  // The alias is the text, not the note's name.
  const second = links[1] as Extract<TextViewInline, { type: "link" }>;
  expect(second.content[0]).toEqual({ type: "text", text: "an alias" });
  // The missing link is dimmed.
  const missing = links[3] as Extract<TextViewInline, { type: "link" }>;
  expect(missing.content[0].type).toBe("textStyle");
});

test("highlights, tags and inline footnotes become inline content", () => {
  const ctx: ObsidianContext = { vault: fakeVault({}), file: "/vault/Home.md" };
  const doc = parse("A ==highlight== word, a #tag and #nested/tags, an inline note ^[the note].", ctx);
  const content = (doc.blocks[0] as { content: TextViewInline[] }).content;
  expect(content.some((n) => n.type === "highlight")).toBe(true);
  const tags = content.filter((n) => n.type === "link" && n.url.startsWith(TAG_SCHEME));
  expect(tags.map((t) => (t.type === "link" ? t.url : ""))).toEqual([`${TAG_SCHEME}tag`, `${TAG_SCHEME}nested/tags`]);
  const ref = content.find((n) => n.type === "footnoteReference");
  expect(ref).toBeTruthy();
  expect(doc.footnotes?.length).toBe(1);
  expect(doc.footnotes?.[0].label).toBe("^[the note]");
});

test("Obsidian's other task statuses stay tasks, with their status visible", () => {
  const source = "- [x] done\n- [ ] todo\n- [/] partial\n- [>] migrated\n- [-] cancelled";
  const out = taskStatusSource(source);
  expect(out).toContain("- [x] done");
  expect(out).toContain("- [ ] todo");
  expect(out).toContain("- [ ] / partial");
  expect(out).toContain("- [ ] > migrated");
  expect(out).toContain("- [ ] - cancelled");
  const doc = TextView.parse(out);
  const list = doc.blocks[0] as Extract<TextViewDocument["blocks"][number], { type: "list" }>;
  expect(list.items.length).toBe(5);
  expect(list.items[0].checked).toBe(true);
  expect(list.items[1].checked).toBe(false);
  expect(list.items[2].checked).toBe(false);
});

test("embeds become images, embedded notes and links for other files", () => {
  const vault = fakeVault({ "Note": "/vault/Note.md" });
  vault.resolveAttachment = (name) => {
    if (name === "Note") {
      return { path: "/vault/Note.md", anchor: null, name, note: true };
    }
    if (name === "image.png" || name === "paper.pdf") {
      return { path: `/vault/attachments/${name}`, anchor: null, name, note: false };
    }
    return { path: null, anchor: null, name, note: false };
  };
  const doc = parse("![[image.png|300x200]] ![[Note#Heading]] ![[paper.pdf]]", { vault, file: "/vault/Home.md" });
  const content = (doc.blocks[0] as { content: TextViewInline[] }).content;
  const image = content.find((n) => n.type === "image");
  expect(image).toEqual({ type: "image", src: "/vault/attachments/image.png", alt: "image.png", width: 300, height: 200 });
  const note = content.find((n) => n.type === "custom" && n.name === NOTE_EMBED);
  expect(note && note.type === "custom" ? note.attributes?.path : null).toBe("/vault/Note.md");
  const file = content.find((n) => n.type === "link" && n.url.startsWith(NOTE_SCHEME));
  expect(file && file.type === "link" ? file.url : "").toBe(`${NOTE_SCHEME}${encodeURIComponent("/vault/attachments/paper.pdf")}`);
});

test("a note with 200 wikilinks resolves within today's budget", async () => {
  const ctx: ObsidianContext = { vault: fakeVault({ "Note": "/vault/Note.md" }), file: "/vault/Home.md" };
  const source = Array.from({ length: 200 }, (_, i) => `[[Note|alias ${i}]]`).join(" ");
  const { ms, result: doc } = await bestOf(() => parse(source, ctx), { within: 50 });
  const content = (doc.blocks[0] as { content: TextViewInline[] }).content;
  expect(content.filter((n) => n.type === "link").length).toBe(200);
  expectWithinBudget("200 wikilinks", ms, 50);
});

test("a heading text becomes the anchor GitHub and Obsidian write", () => {
  expect(headingSlug("A Heading, With Punctuation!")).toBe("a-heading-with-punctuation");
  expect(headingSlug("  Spaces  and   gaps ")).toBe("spaces-and-gaps");
});

test("properties parse text, lists, links, tags, dates and checkboxes", async () => {
  const { parseProperties } = await import("./Properties");
  const props = parseProperties(
    [
      "---",
      "title: A note",
      "tags:",
      "  - home",
      "  - obsidian/vault",
      "aliases: [Start, Dashboard]",
      "draft: false",
      "created: 2025-01-02",
      'related: "[[Note]]"',
      "---",
    ].join("\n"),
  );
  expect(props?.map((p) => [p.key, p.kind])).toEqual([
    ["title", "text"],
    ["tags", "tags"],
    ["aliases", "list"],
    ["draft", "bool"],
    ["created", "date"],
    ["related", "links"],
  ]);
  expect(props?.[1].values).toEqual(["home", "obsidian/vault"]);
  expect(props?.[3].checked).toBe(false);
});

test("an inline YAML tag list is tags, not a plain list", async () => {
  const { parseProperties } = await import("./Properties");
  const props = parseProperties(
    ["---", "tags: [home, obsidian/vault]", "tag: [single]", "aliases: [Start, Dashboard]", "---"].join("\n"),
  );
  expect(props?.map((p) => [p.key, p.kind, p.values])).toEqual([
    ["tags", "tags", ["home", "obsidian/vault"]],
    ["tag", "tags", ["single"]],
    ["aliases", "list", ["Start", "Dashboard"]],
  ]);
});

test("invalid YAML is not read as properties", async () => {
  const { parseProperties } = await import("./Properties");
  expect(parseProperties("---\nkey: [unclosed\n---")).toBe(null);
  expect(parseProperties("---\n  nested: no\n---")).toBe(null);
  expect(parseProperties("---\nnot a property\n---")).toBe(null);
  expect(parseProperties("---\nopen: 1\n")).toBe(null);
});
