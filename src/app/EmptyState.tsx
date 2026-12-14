// What a window with no folder shows, as docs/design/screens/Empty.html draws
// it: open a folder or a vault, one of the folders opened lately, or drop one.

import { cleanup, keymap, Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentWindow } from "nsh/desktop";
import { chooseFolder, setOpenFolder, storeDir } from "./folder";
import { OPEN_FOLDER_KEY } from "./commands";
import { fontExists } from "./fonts";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icon";
import { KeyCap } from "./KeyCap";
import { loadRecentFolders, RECENT_FOLDERS, recentFolders,type RecentFolder } from "./recentFolders";

const SMALL = "text-(length:--text-xs) leading-[1.3333]";
const BODY = "text-(length:--text-sm) leading-[1.4286]";

/** The local paths of dropped `file:` URLs. */
export function droppedPaths(uris: readonly string[]): string[] {
  return uris
    .filter((uri) => uri.startsWith("file:"))
    .map((uri) => decodeURIComponent(uri.replace(/^file:(\/\/(localhost)?)?/, "")).replace(/(.)\/+$/, "$1"));
}

function FolderRow(props: { item: RecentFolder; index: number }) {
  const key = () => `mod+${props.index + 1}`;
  return (
    <Button
      testID={`recent-folder:${props.item.name}`}
      accessibilityLabel={`Open ${props.item.name}`}
      tooltip={props.item.folder}
      onPress={() => void setOpenFolder(props.item.folder)}
      class={`flex-row items-center gap-3 self-stretch rounded-[7px] px-2.5 py-[9px] text-left hover:bg-muted ${props.index === 0 ? "bg-muted" : ""}`}
    >
      <Icon name={props.item.vault ? "book" : "folder"} tone="muted" class="flex-none" />
      <Text class={`line-clamp-1 ${BODY} text-foreground`} style={{ flexGrow: 0, flexShrink: 0, maxWidth: 320 }}>
        {props.item.name}
      </Text>
      {/* The detail gives way first: a long path is cut, the name and key stay. */}
      <Text class={`line-clamp-1 text-right ${SMALL} text-muted-foreground`} style={{ flexGrow: 1, flexShrink: 8, minWidth: 0 }}>
        {props.item.detail}
      </Text>
      <KeyCap label={keymap.label(key())} />
    </Button>
  );
}

export function EmptyState(props: { onDrop: (paths: string[]) => void }) {
  const frame = currentWindow();
  void loadRecentFolders(storeDir());
  const listed = () => recentFolders().slice(0, RECENT_FOLDERS);
  for (let i = 0; i < RECENT_FOLDERS; i++) {
    cleanup(
      keymap.bind(`mod+${i + 1}`, () => {
        const item = listed()[i];
        if (item) void setOpenFolder(item.folder);
      }),
    );
  }
  return (
    <View
      testID="empty-state"
      class="flex-1 bg-background"
      onFileDrop={(e) => {
        const paths = droppedPaths(e.uris);
        if (paths.length > 0) props.onDrop(paths);
      }}
    >
      <View testID="empty-title-bar" desktop={{ windowDrag: true }} class="border-b border-border" style={{ height: frame.titleBar().height }} />
      <View class="flex-1 items-center justify-center">
        <View class="w-[640px] max-w-full gap-7 px-4">
          <View class="gap-2">
            <BrandMark size={34} class="self-start" />
            <Text
              class="mt-1.5 text-[34px] leading-[42px] font-medium text-foreground"
              style={{ fontFamily: fontExists("Newsreader") ? "Newsreader" : "Georgia" }}
            >
              Comonad
            </Text>
            <Text class="text-(length:--text-lg) leading-[1.55] text-muted-foreground">
              Read a folder: its code, its notes, and what changed.
            </Text>
          </View>
          <View class="flex-row gap-2.5">
            <Button
              testID="open-folder"
              accessibilityLabel="Open Folder"
              onPress={() => void chooseFolder()}
              class="h-9 flex-row items-center gap-2 rounded-lg bg-primary-fill px-3.5 active:bg-primary-fill/90"
            >
              <Icon name="folder" tone="on-primary" class="flex-none" />
              <Text class={`${BODY} font-semibold text-primary-fill-foreground`}>Open folder…</Text>
              <Text class={`${SMALL} text-primary-fill-foreground opacity-70`}>{keymap.label(OPEN_FOLDER_KEY)}</Text>
            </Button>
            {/* The same dialog: a vault is a folder, and is read as one by its .obsidian. */}
            <Button
              testID="open-vault"
              accessibilityLabel="Open an Obsidian vault"
              onPress={() => void chooseFolder()}
              class="h-9 flex-row items-center gap-2 rounded-lg border border-border px-3.5 hover:bg-muted"
            >
              <Icon name="book" tone="muted" class="flex-none" />
              <Text class={`${BODY} text-foreground`}>Open an Obsidian vault…</Text>
            </Button>
          </View>
          <If when={recentFolders().length > 0}>
            <View testID="recent-folders" class="gap-0.5">
              <Text class={`px-2.5 pb-1.5 ${SMALL} font-medium text-muted-foreground`}>Recent</Text>
              <Each of={listed()} key={(item) => item.folder}>
                {(item, index) => <FolderRow item={item()} index={index()} />}
              </Each>
            </View>
          </If>
          <View class="border-t border-border pt-3.5">
            <Text class={`${SMALL} text-muted-foreground`}>
              {"Drop a folder on this window, or run "}
              <Text class={`font-mono ${SMALL} text-foreground`}>comonad .</Text>
              {" in a terminal."}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
