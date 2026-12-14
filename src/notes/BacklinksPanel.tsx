// The Links view: the open file's outline and, for a note, the notes that link to the open note, each link with
// its line, and the notes that mention the note's name as plain text. Reading
// only: a press opens the note at the link or the mention. The rows are in
// virtualized lists, so a note with tens of thousands of backlinks makes only
// the rows in view.

import { computed, List, Text, View } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { Button, Tooltip } from "nsh/base";
import type { VaultBacklink, VaultMention } from "comonad-native";
import { SidebarTitle } from "../app/SidebarTitle";
import { Outline } from "../structure/OutlinePanel";
import type { FileStructure } from "../structure/store";
import { CodeReferences } from "../structure/CodeReferences";
import type { CodeLinksState } from "../structure/codeLinks";
import type { BacklinksState } from "./backlinks";

const MARKDOWN = /\.(md|markdown)$/i;

/** A line with its match picked out: the link's words, without its brackets. */
function Excerpt(props: { text: string; start: number; end: number; testID?: string }) {
  const bare = (text: string) => text.replace(/!?\[\[|\]\]/g, "");
  const before = () => bare(props.text.slice(0, props.start));
  const match = () => bare(props.text.slice(props.start, props.end));
  const after = () => bare(props.text.slice(props.end));
  return (
    <Text testID={props.testID} class="min-w-0 line-clamp-2 text-(length:--text-xs) leading-[1.45] text-muted-foreground">
      {before()}
      <Text class="rounded-sm bg-find text-foreground">{match()}</Text>
      {after()}
    </Text>
  );
}

function LinkRow(props: { link: VaultBacklink; onOpen: (file: string, line: number) => void }) {
  return (
    <Button
      testID={`backlink:${props.link.rel}:${props.link.line}:${props.link.matchStart}`}
      accessibilityLabel={`${props.link.rel}, line ${props.link.line + 1}`}
      onPress={() => props.onOpen(props.link.path, props.link.line)}
      class="mx-1 items-stretch rounded-sm px-2.5 py-0.5 hover:bg-accent"
    >
      <Excerpt testID={`backlink-text:${props.link.rel}:${props.link.line}:${props.link.matchStart}`} text={props.link.excerpt} start={props.link.matchStart} end={props.link.matchEnd} />
    </Button>
  );
}

function MentionRow(props: { mention: VaultMention; onOpen: (file: string, line: number) => void }) {
  return (
    <Button
      testID={`mention:${props.mention.rel}:${props.mention.line}:${props.mention.matchStart}`}
      accessibilityLabel={`${props.mention.rel}, line ${props.mention.line + 1}`}
      onPress={() => props.onOpen(props.mention.path, props.mention.line)}
      class="mx-1 items-stretch rounded-sm px-2.5 py-0.5 hover:bg-accent"
    >
      <Excerpt testID={`mention-text:${props.mention.rel}:${props.mention.line}:${props.mention.matchStart}`} text={props.mention.excerpt} start={props.mention.matchStart} end={props.mention.matchEnd} />
    </Button>
  );
}

/** The note a group is in, by its name; its path is the tooltip's. */
function GroupHeader(props: { rel: string; testIDPrefix: string }) {
  const slash = props.rel.lastIndexOf("/");
  const name = (slash < 0 ? props.rel : props.rel.slice(slash + 1)).replace(MARKDOWN, "");
  return (
    <View
      testID={`${props.testIDPrefix}:${props.rel}`}
      accessibilityLabel={props.rel}
      tooltip={
        <Tooltip delay={300}>
          <View class="rounded-md border border-border bg-popover px-2 py-1 shadow-md">
            <Text class="text-(length:--text-xs) leading-[1.3333] text-popover-foreground">{props.rel}</Text>
          </View>
        </Tooltip>
      }
      class="px-3.5 pt-1.5"
    >
      <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{name}</Text>
    </View>
  );
}

/** A section's quiet title, with its count at the right. */
function SectionTitle(props: { title: string; count: number; countTestID: string }) {
  return (
    <View class="flex-row items-center px-3.5 pt-2.5 pb-0.5">
      <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{props.title}</Text>
      <If when={props.count > 0}>
        <Text testID={props.countTestID} class="text-(length:--text-xs) leading-[1.3333] tabular-nums text-muted-foreground">
          {`${props.count}`}
        </Text>
      </If>
    </View>
  );
}

/** What the rows of the linked notes take, for a list only as tall as they are. */
function listHeight(rows: readonly BacklinkRow[]): number {
  let height = 8;
  for (const row of rows) height += row.kind === "group" ? 26 : row.link.excerpt.length > 44 ? 39 : 22;
  return height;
}

/** A link from here's height, and the most its list takes before it scrolls. */
const OUTGOING_ROW = 23;
const OUTGOING_HEIGHT = 230;

type BacklinkRow =
  | { kind: "group"; key: string; rel: string }
  | { kind: "link"; key: string; link: VaultBacklink };

type MentionRowItem =
  | { kind: "group"; key: string; rel: string }
  | { kind: "mention"; key: string; mention: VaultMention };

function BacklinkListRow(props: { row: BacklinkRow; onOpen: (file: string, line: number) => void }) {
  if (props.row.kind === "group") return <GroupHeader rel={props.row.rel} testIDPrefix="backlink-group" />;
  return <LinkRow link={props.row.link} onOpen={props.onOpen} />;
}

function MentionListRow(props: { row: MentionRowItem; onOpen: (file: string, line: number) => void }) {
  if (props.row.kind === "group") return <GroupHeader rel={props.row.rel} testIDPrefix="unlinked-group" />;
  return <MentionRow mention={props.row.mention} onOpen={props.onOpen} />;
}

/**
 * For a code file, its outline, references and mentions. For a note, its backlinks, and its unlinked mentions (collapsed, and found
 * only when the section is opened). `onOpen` opens a linking note at a line.
 */
export function BacklinksPanel(props: {
  file: string | null;
  state: BacklinksState;
  onOpen: (file: string, line: number) => void;
  /** Closes the sidebar, from the title row's button. */
  onClose: () => void;
  /** The open file's definitions, or headings, above its links. */
  structure: FileStructure | null;
  onGo: (file: string, line: number, column: number) => void;
  /** A code file's references and mentions, and where a press on one goes. */
  code: CodeLinksState;
  onReference: (relative: string, line: number, column: number) => void;
}) {
  const fileName = () => (props.file === null ? null : props.file.slice(props.file.lastIndexOf("/") + 1));
  const outlined = () => props.structure !== null && props.structure.language() !== "";
  const note = () => props.file !== null && MARKDOWN.test(props.file);
  const backlinkRows = computed(() =>
    props.state.groups().flatMap((group) => [
      { kind: "group" as const, key: `group:${group.rel}`, rel: group.rel },
      ...group.links.map((link) => ({
        kind: "link" as const,
        key: `link:${link.rel}:${link.line}:${link.matchStart}:${link.matchEnd}`,
        link,
      })),
    ]),
  );
  const mentionRows = computed(() =>
    props.state.mentions().flatMap((group) => [
      { kind: "group" as const, key: `group:${group.rel}`, rel: group.rel },
      ...group.mentions.map((mention) => ({
        kind: "mention" as const,
        key: `mention:${mention.rel}:${mention.line}:${mention.matchStart}:${mention.matchEnd}`,
        mention,
      })),
    ]),
  );
  const unlinkedText = () => {
    if (!props.state.unlinkedOpen()) return "Unlinked mentions";
    return props.state.mentionCount() > 0
      ? `Unlinked mentions · ${props.state.mentionCount()}`
      : "Unlinked mentions";
  };
  return (
    <View testID="backlinks-panel" class="flex-1">
      <SidebarTitle
        testID="backlinks-header"
        title="Links"
        badge={note() ? null : fileName()}
        badgeTestID="links-file"
        onClose={props.onClose}
      />
      <If when={outlined()}>
        <View testID="links-outline" class="flex-none border-b border-border pb-1">
          <Text class="px-3 pt-2 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">Outline</Text>
          <Outline structure={props.structure} onGo={props.onGo} compact={{ maxHeight: 320 }} />
        </View>
      </If>
      <If
        when={note()}
        else={
          <If when={!outlined()} else={<CodeReferences state={props.code} onOpen={props.onReference} />}>
            <Text testID="backlinks-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
              Open a Markdown note to see its backlinks.
            </Text>
          </If>
        }
      >
        <If
          when={!props.state.loading()}
          else={
            <Text class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
              Finding backlinks…
            </Text>
          }
        >
          <SectionTitle title="Linked here" count={props.state.count()} countTestID="backlinks-count" />
          <If
            when={backlinkRows().length > 0}
            else={
              <Text testID="no-backlinks" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                No backlinks
              </Text>
            }
          >
            <List
              testID="backlinks-list"
              scrollbar={themedScrollbar()}
              each={backlinkRows()}
              keyExtractor={(row) => row.key}
              class="shrink grow-0"
              style={{ height: listHeight(backlinkRows()) }}
              contentClass="py-1"
            >
              {(row) => <BacklinkListRow row={row()} onOpen={props.onOpen} />}
            </List>
          </If>
        </If>
        <If when={props.state.outgoing().length > 0}>
          <View testID="links-from" class="flex-none border-t border-border pb-1">
            <SectionTitle title="Links from here" count={props.state.outgoing().length} countTestID="links-from-count" />
            {/* A list: a long note may link to thousands. */}
            <List
              testID="links-from-list"
              scrollbar={themedScrollbar()}
              each={props.state.outgoing()}
              keyExtractor={(link) => link.path}
              class="grow-0"
              style={{ height: Math.min(props.state.outgoing().length * OUTGOING_ROW, OUTGOING_HEIGHT) }}
            >
              {(link) => (
                <Button
                  testID={`link-to:${link().name}`}
                  accessibilityLabel={`Open ${link().name}`}
                  onPress={() => props.onOpen(link().path, 0)}
                  class="mx-1 items-stretch rounded-sm px-2.5 py-0.5 hover:bg-accent"
                >
                  <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{link().name}</Text>
                </Button>
              )}
            </List>
          </View>
        </If>
        <View class={`border-t border-border ${props.state.unlinkedOpen() ? "flex-1" : ""}`}>
          <Button
            testID="unlinked-toggle"
            accessibilityLabel={unlinkedText()}
            accessibilityState={{ expanded: props.state.unlinkedOpen() }}
            onPress={() => props.state.toggleUnlinked()}
            class="w-full flex-row items-center gap-1.5 px-3.5 py-2 hover:bg-accent"
          >
            <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{`${unlinkedText()} ·`}</Text>
            <Text class="text-(length:--text-xs) leading-[1.3333] text-primary">{props.state.unlinkedOpen() ? "Hide" : "Show"}</Text>
          </Button>
          <If when={props.state.unlinkedOpen()}>
            <If
              when={!props.state.mentionsLoading()}
              else={
                <Text class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                  Finding mentions…
                </Text>
              }
            >
              <If
                when={mentionRows().length > 0}
                else={
                  <Text
                    testID="no-unlinked-mentions"
                    class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground"
                  >
                    No unlinked mentions
                  </Text>
                }
              >
                <List
                  testID="unlinked-list"
                  scrollbar={themedScrollbar()}
                  each={mentionRows()}
                  keyExtractor={(row) => row.key}
                  class="flex-1"
                  contentClass="py-1"
                >
                  {(row) => <MentionListRow row={row()} onOpen={props.onOpen} />}
                </List>
              </If>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
