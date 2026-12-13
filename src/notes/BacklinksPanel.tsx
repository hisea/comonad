// The Links view: the open file's outline and, for a note, the notes that link to the open note, each link with
// its line, and the notes that mention the note's name as plain text. Reading
// only: a press opens the note at the link or the mention. The rows are in
// virtualized lists, so a note with tens of thousands of backlinks makes only
// the rows in view.

import { computed, List, Text, View } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { Button } from "nsh/base";
import type { VaultBacklink, VaultMention } from "comonad-native";
import { Icon, iconSize } from "../app/Icon";
import { SidebarTitle } from "../app/SidebarTitle";
import { Outline } from "../structure/OutlinePanel";
import type { FileStructure } from "../structure/store";
import type { BacklinksState } from "./backlinks";

const MARKDOWN = /\.(md|markdown)$/i;

/** A line with its match picked out: the link's syntax, or the name's words. */
function Excerpt(props: { text: string; start: number; end: number; testID?: string }) {
  const before = () => props.text.slice(0, props.start);
  const match = () => props.text.slice(props.start, props.end);
  const after = () => props.text.slice(props.end);
  return (
    <Text testID={props.testID} class="min-w-0 line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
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
      class="mx-1 flex-row items-start gap-1.5 rounded-sm px-2 py-0.5 hover:bg-accent"
    >
      <Text class="w-7 shrink-0 text-right text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {`${props.link.line + 1}`}
      </Text>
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
      class="mx-1 flex-row items-start gap-1.5 rounded-sm px-2 py-0.5 hover:bg-accent"
    >
      <Text class="w-7 shrink-0 text-right text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {`${props.mention.line + 1}`}
      </Text>
      <Excerpt testID={`mention-text:${props.mention.rel}:${props.mention.line}:${props.mention.matchStart}`} text={props.mention.excerpt} start={props.mention.matchStart} end={props.mention.matchEnd} />
    </Button>
  );
}

/** The note a group is in: its name, then its folder. */
function GroupHeader(props: { rel: string; testIDPrefix: string }) {
  const slash = props.rel.lastIndexOf("/");
  const name = (slash < 0 ? props.rel : props.rel.slice(slash + 1)).replace(MARKDOWN, "");
  const folder = slash < 0 ? "" : props.rel.slice(0, slash);
  return (
    <View testID={`${props.testIDPrefix}:${props.rel}`} class="flex-row items-baseline gap-1.5 px-3 pt-2 pb-0.5">
      <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-semibold text-foreground">{name}</Text>
      <If when={folder !== ""}>
        <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{folder}</Text>
      </If>
    </View>
  );
}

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
 * The open note's backlinks, and its unlinked mentions (collapsed, and found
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
          <If when={!outlined()}>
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
          <View class="flex-row items-center px-3 pt-2">
            <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">Linked here</Text>
            <If when={props.state.count() > 0}>
              <Text testID="backlinks-count" class="text-(length:--text-xs) leading-[1.3333] tabular-nums text-muted-foreground">
                {props.state.count() === 1 ? "1 link" : `${props.state.count()} links`}
              </Text>
            </If>
          </View>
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
              class="flex-1"
              contentClass="py-1"
            >
              {(row) => <BacklinkListRow row={row()} onOpen={props.onOpen} />}
            </List>
          </If>
        </If>
        <View class={`border-t border-border ${props.state.unlinkedOpen() ? "flex-1" : ""}`}>
          <Button
            testID="unlinked-toggle"
            accessibilityLabel={unlinkedText()}
            accessibilityState={{ expanded: props.state.unlinkedOpen() }}
            onPress={() => props.state.toggleUnlinked()}
            class="w-full flex-row items-center gap-1.5 px-3 py-1.5 hover:bg-accent"
          >
            <Icon name={props.state.unlinkedOpen() ? "chevron-down" : "chevron-right"} size={iconSize() * 0.75} class="flex-none" />
            <Text class="min-w-0 flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{unlinkedText()}</Text>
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
