// The Backlinks panel: the notes that link to the open note, each link with
// its line, and the notes that mention the note's name as plain text. Reading
// only: a press opens the note at the link or the mention.

import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { VaultBacklink, VaultMention } from "comonad-native";
import type { BacklinksState } from "./backlinks";

const MARKDOWN = /\.(md|markdown)$/i;

/** A line with its match picked out: the link's syntax, or the name's words. */
function Excerpt(props: { text: string; start: number; end: number; testID?: string }) {
  const before = () => props.text.slice(0, props.start);
  const match = () => props.text.slice(props.start, props.end);
  const after = () => props.text.slice(props.end);
  return (
    <Text testID={props.testID} class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-foreground">
      {before()}
      <Text class="font-medium text-blue-600 dark:text-blue-400">{match()}</Text>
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
      <Excerpt text={props.link.excerpt} start={props.link.matchStart} end={props.link.matchEnd} />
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
      <Excerpt text={props.mention.excerpt} start={props.mention.matchStart} end={props.mention.matchEnd} />
    </Button>
  );
}

/** The note a group is in: its name, then its folder. */
function GroupHeader(props: { rel: string }) {
  const slash = props.rel.lastIndexOf("/");
  const name = slash < 0 ? props.rel : props.rel.slice(slash + 1);
  const folder = slash < 0 ? "" : props.rel.slice(0, slash);
  return (
    <View class="flex-row items-baseline gap-1.5 px-3 pt-2 pb-0.5">
      <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-semibold text-foreground">{name}</Text>
      <If when={folder !== ""}>
        <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{folder}</Text>
      </If>
    </View>
  );
}

/**
 * The open note's backlinks, and its unlinked mentions (collapsed, and found
 * only when the section is opened). `onOpen` opens a linking note at a line.
 */
export function BacklinksPanel(props: {
  file: string | null;
  state: BacklinksState;
  onOpen: (file: string, line: number) => void;
}) {
  const note = () => props.file !== null && MARKDOWN.test(props.file);
  const groups = () => props.state.groups();
  const mentions = () => props.state.mentions();
  const unlinkedText = () => {
    if (!props.state.unlinkedOpen()) return "Unlinked mentions";
    return props.state.mentionCount() > 0
      ? `Unlinked mentions · ${props.state.mentionCount()}`
      : "Unlinked mentions";
  };
  return (
    <View testID="backlinks-panel" class="flex-1">
      <View class="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
        <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">Backlinks</Text>
        <If when={note() && props.state.count() > 0}>
          <Text testID="backlinks-count" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {props.state.count() === 1 ? "1 link" : `${props.state.count()} links`}
          </Text>
        </If>
      </View>
      <If
        when={note()}
        else={
          <Text testID="backlinks-empty" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
            Open a Markdown note to see its backlinks.
          </Text>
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
          <If
            when={groups().length > 0}
            else={
              <Text testID="no-backlinks" class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                No backlinks
              </Text>
            }
          >
            <Scroll testID="backlinks-list" class="flex-1 py-1">
              <Each of={groups()}>
                {(group) => (
                  <View testID={`backlink-group:${group().rel}`}>
                    <GroupHeader rel={group().rel} />
                    <Each of={group().links}>
                      {(link) => <LinkRow link={link()} onOpen={props.onOpen} />}
                    </Each>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>
        </If>
        <View class="border-t border-border">
          <Button
            testID="unlinked-toggle"
            accessibilityLabel={unlinkedText()}
            accessibilityState={{ expanded: props.state.unlinkedOpen() }}
            onPress={() => props.state.toggleUnlinked()}
            class="w-full flex-row items-center gap-1.5 px-3 py-1.5 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
              {props.state.unlinkedOpen() ? "▾" : "▸"}
            </Text>
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{unlinkedText()}</Text>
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
                when={mentions().length > 0}
                else={
                  <Text
                    testID="no-unlinked-mentions"
                    class="px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground"
                  >
                    No unlinked mentions
                  </Text>
                }
              >
                <Scroll testID="unlinked-list" class="flex-1 py-1">
                  <Each of={mentions()}>
                    {(group) => (
                      <View testID={`unlinked-group:${group().rel}`}>
                        <GroupHeader rel={group().rel} />
                        <Each of={group().mentions}>
                          {(mention) => <MentionRow mention={mention()} onOpen={props.onOpen} />}
                        </Each>
                      </View>
                    )}
                  </Each>
                </Scroll>
              </If>
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
