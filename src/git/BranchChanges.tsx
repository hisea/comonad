// The left pane of a branch view: what the branch changes against its base,
// above the branch's file tree. A press on a row opens the file's diff.

import { List, Text, View } from "nsh";
import { Button } from "nsh/base";
import { themedScrollbar } from "../app/scrollbars";
import type { Change } from "../diff/changes";
import { KIND_MARK } from "../diff/ChangesPanel";
import { FileIcon } from "../files/FileIcon";

const ROW = 27;
/** How many rows show before the list scrolls. */
const ROWS_SHOWN = 10;

/** A changed file as the list names it: its folder's name and its own. */
function shortName(path: string): string {
  return path.split("/").slice(-2).join("/");
}

export function BranchChanges(props: {
  /** How the base is named. */
  base: string;
  changes: readonly Change[];
  /** The path whose diff is open. */
  selected: string | null;
  onOpen: (path: string) => void;
}) {
  return (
    <View testID="branch-changes" class="flex-none px-1.5 pt-2">
      <View class="flex-row items-center gap-2 px-2 pb-2 pt-1">
        <Text class="flex-1 line-clamp-1 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">
          {`Changed against ${props.base}`}
        </Text>
        <Text testID="branch-changes-count" class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">
          {String(props.changes.length)}
        </Text>
      </View>
      <View style={{ height: Math.min(props.changes.length, ROWS_SHOWN) * ROW }}>
        <List each={props.changes} keyExtractor={(c) => c.path} scrollbar={themedScrollbar()} class="flex-1">
          {(change) => (
            <Button
              testID={`branch-change:${change().path}`}
              accessibilityLabel={`${change().path}, ${KIND_MARK[change().kind].label}`}
              tooltip={change().path}
              onPress={() => props.onOpen(change().path)}
              class={`h-[26px] mb-px flex-row items-center gap-1.5 rounded-[5px] px-2 py-0 ${
                props.selected === change().path ? "bg-accent" : "hover:bg-accent/60"
              }`}
            >
              <FileIcon name={change().path.slice(change().path.lastIndexOf("/") + 1)} />
              <Text
                class={`flex-1 line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground ${
                  props.selected === change().path ? "font-medium" : ""
                }`}
              >
                {shortName(change().path)}
              </Text>
              <Text class={`flex-none text-[11px] leading-[14px] font-semibold ${KIND_MARK[change().kind].class}`}>
                {KIND_MARK[change().kind].letter}
              </Text>
            </Button>
          )}
        </List>
      </View>
    </View>
  );
}
