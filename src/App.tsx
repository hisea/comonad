import { batch, Clipboard, cleanup, computed, effect, host, keymap, lifecycle, linkedSignal, mount, Notifications, setColorScheme, setTheme, signal, Text, untracked, UrlScheme, View } from "nsh";
import { AlertDialog, Button, Scrollbar, Tooltip } from "nsh/base";
import { Icon, iconSize } from "./app/Icon";
import { IconButton } from "./app/IconButton";
import { Sidebar } from "./app/SidebarFrame";
import { ResizeHandle } from "./app/ResizeHandle";
import { SIDEBAR_VIEWS, type SidebarView } from "./app/sidebar";
import {
  readSidebarView,
  releaseWindowLayout,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  TREE_DEFAULT,
  TREE_MAX,
  TREE_MIN,
  windowLayout,
  writeSidebarView,
} from "./app/layout";
import { Application, currentWindow, focusedWindow, isAvailable, Menu, Window } from "nsh/desktop";
import fs from "fs/promises";
import path from "path";
import { GitParse, GitRepo, Vault } from "comonad-native";
import { openSettings, Settings, loadSettingsPart, toggleSettings } from "./app/SettingsView";
import { About, aboutOpen, openAbout } from "./app/AboutView";
import { Licenses, licensesOpen, openLicenses } from "./app/LicensesView";
import {
  activeThemeId,
  appearance,
  DEFAULT_SETTINGS,
  fontSettings,
  loadSettings,
  setCodeFont,
  confirmDelete,
  settingsNotice,
  settingsOpen,
  themeDarkId,
  themeLightId,
  toggleLightDark,
} from "./app/settings";
import { loadInstalledFonts } from "./app/fonts";
import { customVerticalScrollbarSuppressed, themedScrollbar } from "./app/scrollbars";
import "./app/readingFonts";
import { themeFor } from "./app/theme";
import { TITLE_BAR } from "./app/titleBar";
import { AnnotationsPanel } from "./annotations/Annotate";
import { ChangesPanel } from "./diff/ChangesPanel";
import { type ChangeStats, readStats, statsOf } from "./diff/changeStats";
import { baseName, type Base, type Change, changedFolders, changesByPath, HEAD_BASE, readChanges, sameBase, type ChangesResult } from "./diff/changes";
import { folderAnnotations } from "./annotations/folder";
import { branchScope, resolveScope, scopeKey } from "./annotations/scope";
import { type Annotation, type Filter, shownBy } from "./annotations/model";
import { absoluteIn, relativeTo } from "./annotations/paths";
import { agentConfig } from "./annotations/connect";
import { CodeView, type GoTo, relativePath, type Reveal } from "./code/CodeView";
import { folderIndexes } from "./structure/folderIndex";
import { navigation } from "./structure/navigation";
import { OutlinePanel } from "./structure/OutlinePanel";
import { StructurePalette } from "./structure/StructurePalette";
import { openStructure } from "./structure/store";
import { DiagramEngineView } from "./markdown/Diagram";
import { BacklinksPanel } from "./notes/BacklinksPanel";
import { backlinksFor } from "./notes/backlinks";
import { codeLinksFor } from "./structure/codeLinks";
import { DiffPane } from "./diff/DiffPane";
import {
  type AppCommand,
  BACK_KEY,
  bindCommands,
  commands,
  FORWARD_KEY,
  OPEN_FOLDER_KEY,
  PALETTE_ALIAS_KEY,
  PALETTE_KEY,
  QUICK_OPEN_KEY,
  SETTINGS_KEY,
  SWITCH_FOLDER_KEY,
  ZOOM_COMMANDS,
  ZOOM_IN_SHIFT_KEY,
} from "./app/commands";
import { closePalette, isStructureMode, openPalette, paletteRequest } from "./app/palette";
import { AppKeys } from "./keybindings/AppKeys";
import { editMenu } from "./keybindings/editMenu";
import { editorHasFocus, focusedReader } from "./editor/target";
import { effectiveKey, hasEntry } from "./keybindings/model";
import {
  defaultKeybindingsText,
  keybindings,
  keybindingsFile,
  keybindingsNotice,
  loadKeybindings,
} from "./keybindings/store";
import { FileTree, type TreeRequest } from "./files/FileTree";
import { QuickOpen } from "./search/QuickOpen";
import { SearchPanel, type SearchSelection } from "./search/SearchPanel";
import type { AnchorRequest } from "./markdown/MarkdownView";
import { COPY_KEY, copyForAgent, copyNotice } from "./annotations/copy";
import { abandonPrompt, confirmUnsaved, pendingPrompt, unsavedAt, unsavedCount, unsavedFiles } from "./files/edit";
import { conflictNotification, conflictNotifier, STATE_CLASS, STATE_DOT_CLASS } from "./files/fileState";
import { chooseFolder, openFolder, openLaunchFolder, setOpenFolder, storeDir, switchToFolder } from "./app/folder";
import { folderChanges } from "./diff/folderChanges";
import type { Compare } from "./diff/gutterMarks";
import { gitIn } from "./diff/git";
import { fileIndex } from "./search/fileIndex";
import { folderNavigation, navigationFor, navigationSaved } from "./app/recent";
import { fileSessions, type FileSession } from "./files/session";
import {
  canRestoreFromTrash,
  copyName,
  createFile as createFileOnDisk,
  createFolder as createFolderOnDisk,
  deleteEntry,
  duplicateEntry,
  isAtOrUnder,
  remapPath,
  renameEntry,
  restoreEntry,
  revealEntry,
} from "./files/operations";
import { loadZoom, zoomIn, zoomLevel, zoomNotice } from "./app/zoom";
import { type OpenTarget } from "./open/target";
import { openFiles, openLaunch, openLink, type OpenHost, type OpenWindow } from "./open/windows";
import { installCli, installMessage } from "./open/cli";
import { BranchBanner } from "./git/BranchBanner";
import { BranchChanges } from "./git/BranchChanges";
import { locationLabel } from "./git/locationLabel";
import { KeyCap } from "./app/KeyCap";
import { EmptyState } from "./app/EmptyState";
import { rememberFolder } from "./app/recentFolders";
import { FolderPicker } from "./app/FolderPicker";
import { LocationPicker } from "./git/LocationPicker";
import { type BranchInfo, checkoutBranch, gitError, otherWorktreeFor, placeRecency, readRepository, rememberPlace, type RepositoryResult, worktreeName, type WorktreeInfo } from "./git/repository";
import { BranchFiles, branchSearchSource, readBranchFile, readBranchTree } from "./git/branch";
import { readFileContent } from "./files/file";
import { confirmCheckout, redirectToWorktree, refuseDirty, showGitError } from "./git/Checkout";
import { folderTrail, type FolderTrail } from "./app/folderTrail";
import {
  cachedChanges,
  cachedRepository,
  rememberChanges,
  rememberRepository,
} from "./app/folderCache";
import { cancelSwitch, holdRestore, measureSwitch, switchSettled } from "./app/switchTiming";
import { vaultFor } from "./markdown/vault";
import { shownName } from "./markdown/title";
import { setVimApp, wantVimFocus } from "./vim/store";
import { NUL } from "./app/nulChar";
import { writeClipboard } from "./app/clipboard";

/** A comparison with nothing to list. */
const NO_CHANGES: readonly Change[] = [];

// A file the system, a link or the command line asked the main window to
// show; the folder's view takes it, opens the file at its line, and clears it.
const mainRequest = signal<OpenTarget | null>(null);
// The title says "(read-only)" while a window browses a branch from git objects.
const readOnlyTitle = signal<string | null>(null);
const mainTrail = folderTrail();
// A quiet note about a path that could not be opened, or the command-line
// tool; it goes by itself.
const openNotice = signal<string | null>(null);
let openNoticeTimer: ReturnType<typeof setTimeout> | undefined;
function showOpenNotice(message: string | null): void {
  clearTimeout(openNoticeTimer);
  openNotice.set(message);
  if (message !== null) {
    openNoticeTimer = setTimeout(() => openNotice.set(null), 4000);
  }
}

/** A window opened for a folder of its own; the main window is not in this list. */
interface ExtraWindow {
  id: string;
  folder: ReturnType<typeof signal<string>>;
  request: ReturnType<typeof signal<OpenTarget | null>>;
  trail: FolderTrail;
  readOnlyTitle: ReturnType<typeof signal<string | null>>;
}
const extraWindows = signal<readonly ExtraWindow[]>([]);
let nextExtraWindow = 0;
// The main folder is being looked up: a second folder asked for meanwhile
// gets a window of its own, and the main window keeps the first.
let openingMainFolder = false;

// The windows opening requests may reuse, registered by each folder view.
const openWindows = signal<readonly OpenWindow[]>([]);
function registerOpenWindow(window: OpenWindow): () => void {
  openWindows.update((list) => [...list, window]);
  return () => openWindows.update((list) => list.filter((w) => w !== window));
}

/** Opens a window for `target`'s folder, or shows it in the main window when none is open. */
const openHost: OpenHost = {
  params: host.params,
  windows: () => openWindows(),
  create(target) {
    if (openFolder() === target.folder) {
      if (target.file) mainRequest.set(target);
      return;
    }
    if (openFolder() === null && !openingMainFolder) {
      openingMainFolder = true;
      void setOpenFolder(target.folder).then((opened) => {
        openingMainFolder = false;
        if (!opened) {
          showOpenNotice(`Cannot open ${target.folder}`);
          return;
        }
        if (target.file) mainRequest.set(target);
      });
      return;
    }
    const id = `folder-${++nextExtraWindow}`;
    const request = signal<OpenTarget | null>(target.file ? target : null);
    extraWindows.update((list) => [...list, { id, folder: signal(target.folder), request, trail: folderTrail(), readOnlyTitle: signal(null) }]);
  },
  notice: showOpenNotice,
};

/** Closes an extra window: its folder view goes with it. */
function closeExtraWindow(id: string): void {
  extraWindows.update((list) => list.filter((w) => w.id !== id));
  releaseWindowLayout(id);
}

/** Opens `folder` in a window of its own, as Command+Enter in the picker does. */
function openFolderInNewWindow(folder: string, branch?: string, compare = false): void {
  const id = `folder-${++nextExtraWindow}`;
  const request = signal<OpenTarget | null>(
    branch ? { folder, file: null, line: 0, column: 0, branch, ...(compare ? { compare: true as const } : {}) } : null,
  );
  extraWindows.update((list) => [...list, { id, folder: signal(folder), request, trail: folderTrail(), readOnlyTitle: signal(null) }]);
}

/** The settings.json to start from when the file does not exist yet. */
function defaultSettingsText(): string {
  const d = DEFAULT_SETTINGS;
  return JSON.stringify(
    {
      version: 1,
      themeLight: d.themeLight,
      themeDark: d.themeDark,
      appearance: d.appearance,
      fileIcons: d.fileIcons,
      highlighter: d.highlighter,
      fonts: d.fonts,
      confirmDelete: d.confirmDelete,
      autoIndent: d.autoIndent,
      autoClose: d.autoClose,
      vimClipboard: d.vimClipboard,
      keymap: d.keymap,
    },
    null,
    2,
  ) + "\n";
}

/** The text a missing settings or keybindings file starts with, unsaved until the user saves it. */
function seedFor(file: string): string {
  return path.basename(file) === "keybindings.json" ? defaultKeybindingsText() : defaultSettingsText();
}

/**
 * Opens settings.json in the main code view, as an ordinary file; with no
 * folder open, its folder becomes the window's. A missing file starts with
 * the defaults as unsaved text, and is created only on Save.
 */
function openSettingsFile(file: string): void {
  void (async () => {
    if (openFolder() === null) {
      const folder = path.dirname(file);
      if (!(await setOpenFolder(folder))) {
        showOpenNotice(`Cannot open ${folder}`);
        return;
      }
    }
    const folder = openFolder();
    if (folder === null) return;
    mainRequest.set({ folder, file, line: 0, column: 0, seed: seedFor(file) });
  })();
}

// Text colors are set on every Text: a Text without one can be drawn dark on a
// dark background (nsh 0.9.0).

// The commands that need no folder, or only the folder's path: Open Folder, the
// palette, Quick Open when a folder is open, and zoom.
const APP_COMMANDS: readonly AppCommand[] = [
  {
    id: "folder.open",
    title: "Open Folder",
    category: "File",
    key: OPEN_FOLDER_KEY,
    keyOptions: { when: "always", overFocused: true },
    run: () => void chooseFolder(),
  },
  {
    id: "cli.install",
    title: "Install command-line tool",
    category: "File",
    run: async () => {
      const result = await installCli();
      showOpenNotice(installMessage(result));
    },
  },
  {
    id: "palette.commands",
    title: "Show All Commands",
    category: "View",
    key: PALETTE_KEY,
    keyOptions: { when: "always", overFocused: true },
    remember: false,
    run: (windowId) => openPalette("commands", windowId),
  },
  {
    id: "quick-open",
    title: "Quick Open",
    category: "Go",
    key: QUICK_OPEN_KEY,
    keyOptions: { when: "always" },
    when: () => openFolder() !== null,
    run: (windowId) => openPalette("files", windowId),
  },
  {
    id: "theme.color",
    title: "Color theme",
    category: "View",
    run: (windowId) => openPalette("themes", windowId),
  },
  {
    id: "theme.toggle",
    title: "Toggle light/dark",
    category: "View",
    run: toggleLightDark,
  },
  {
    id: "settings.open",
    title: "Open Settings",
    category: "View",
    key: SETTINGS_KEY,
    keyOptions: { when: "always", overFocused: true },
    run: toggleSettings,
  },
  { id: "font.code", title: "Code font", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.codeSize", title: "Code font size", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.codeLineHeight", title: "Code line height", category: "Fonts", run: () => openSettings("fonts") },
  {
    id: "font.codeLigatures",
    title: "Toggle code ligatures",
    category: "Fonts",
    run: () => setCodeFont({ ligatures: !fontSettings().code.ligatures }),
  },
  { id: "font.reading", title: "Reading font", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.readingSize", title: "Reading font size", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.readingLineHeight", title: "Reading line height", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.readingWidth", title: "Reading width", category: "Fonts", run: () => openSettings("fonts") },
  { id: "font.uiSize", title: "Interface font size", category: "Fonts", run: () => openSettings("fonts") },
  ...ZOOM_COMMANDS,
  // The palette and zoom keys that came before the palette moved and the
  // platform key for `=`: the same commands' older shortcuts, still bound and
  // changeable, and gone once the main shortcut is changed.
  {
    id: "palette.commands.alias",
    title: "Show All Commands (mod+k)",
    category: "View",
    hidden: true,
    key: PALETTE_ALIAS_KEY,
    keyOptions: { when: "always", overFocused: true },
    when: () => openFolder() === null && !hasEntry(keybindings(), "palette.commands"),
    remember: false,
    run: (windowId) => openPalette("commands", windowId),
  },
  {
    id: "zoom-in.shift",
    title: "Zoom in (Command+Shift+=)",
    category: "View",
    hidden: true,
    key: ZOOM_IN_SHIFT_KEY,
    keyOptions: { when: "always", overFocused: true },
    when: () => !hasEntry(keybindings(), "zoom-in"),
    run: zoomIn,
  },
];

/** Asks whether to update the vault's links after a note's rename; says whether the user chose to. */
async function offerLinkUpdate(count: number, name: string): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: `Update ${count === 1 ? "1 link" : `${count} links`} to ${name}?`,
    description: `The vault's notes that link to ${name} will name its new path.`,
    actions: [
      { id: "update", label: "Update links" },
      { id: "skip", label: "Skip" },
    ],
    closeOnEscape: true,
  });
  return action === "update";
}

/** The unsaved or conflict mark, as a drawn dot (or the conflict's "!"), centered with a row's text. */
function StatusMark(props: { conflict: boolean }) {
  return (
    <If
      when={props.conflict}
      else={
        <View
          class={`flex-none rounded-full ${STATE_DOT_CLASS.unsaved}`}
          style={{ width: iconSize() * 0.375, height: iconSize() * 0.375 }}
        />
      }
    >
      <Text class={`text-(length:--text-xs) leading-[1.3333] font-bold ${STATE_CLASS.conflict}`}>!</Text>
    </If>
  );
}

/** The files with unsaved changes, under the header: each opens its file. */
function UnsavedPanel(props: { root: string; files: readonly { file: string; conflict: boolean }[]; onOpen: (file: string) => void }) {
  return (
    <View testID="pending-files" class="flex-row flex-wrap gap-1 border-b border-border bg-background px-3 py-1.5">
      <Each of={props.files}>
        {(entry) => {
          const file = () => entry().file;
          const rel = () => relativePath(props.root, file());
          return (
            <Button
              testID={`pending:${rel()}`}
              accessibilityLabel={`${entry().conflict ? "Conflict" : "Unsaved"}: ${rel()}`}
              onPress={() => props.onOpen(file())}
              class="flex-row items-center gap-1.5 rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
            >
              <StatusMark conflict={entry().conflict} />
              <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-foreground">{rel()}</Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

/** The recent files switcher: most recent first, the selection moved by ctrl+tab while ctrl is held. */
function RecentSwitcher(props: {
  root: string;
  files: readonly string[];
  selected: number;
  onChoose: (index: number) => void;
}) {
  return (
    <View testID="recent-switcher" class="absolute left-0 right-0 top-14 items-center">
      <View class="w-[430px] overflow-hidden rounded-md border border-border bg-background shadow-lg">
        <View class="border-b border-border px-3 py-1.5">
          <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Recent files</Text>
        </View>
        <Each of={props.files}>
          {(file, i) => {
            const rel = () => relativePath(props.root, file());
            const dir = () => path.dirname(rel());
            const note = () => unsavedAt(file());
            return (
              <Button
                testID={`recent:${rel()}`}
                accessibilityLabel={rel()}
                onPress={() => props.onChoose(i())}
                class={`w-full flex-row items-center gap-2 px-3 py-1.5 text-left hover:bg-accent ${
                  i() === props.selected ? "bg-accent" : ""
                }`}
              >
                <View class="w-3 items-center justify-center">
                  <If when={note()}>{(u) => <StatusMark conflict={u()!.conflict} />}</If>
                </View>
                <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{shownName(props.root, path.basename(rel()))}</Text>
                <Text class="line-clamp-1 flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                  {dir() === "." ? "" : dir()}
                </Text>
              </Button>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

/** A branch browsed read-only, from the commits git has. */
interface BranchView {
  name: string;
  rev: string;
  remote: boolean;
  sha: string;
  short: string;
  subject: string;
  /** The folder the git commands run in (the worktree root). */
  folder: string;
  root: string;
}

function FolderView(props: {
  path: string;
  /** A file to show, from the system, a link or the command line; cleared once shown. */
  request: () => OpenTarget | null | undefined;
  onRequest: (target: OpenTarget | null) => void;
  /** The window it renders in, for bringing it to the front. */
  windowId: string;
  /** Switches this window's folder in place; the main window opens it as the app's folder. */
  switchFolder?: (folder: string) => Promise<boolean>;
  /** This window's worktree trail, and the read-only title it shows. */
  trail: FolderTrail;
  titleState: ReturnType<typeof signal<string | null>>;
}) {
  const frame = currentWindow();
  const titleBar = () => frame.titleBar();
  // One file is shown at a time; there are no tabs. The sessions keep each
  // file's state while the folder is open.
  if (props.trail.history().length === 0) props.trail.reset({ folder: props.path, file: null, line: 0 });
  const sessions = fileSessions();
  // Recent files and the back/forward history, remembered across launches and
  // kept in memory for the next visit: they are there when the folder shows,
  // and what the store has arrives after.
  const memory = navigationFor(props.path, storeDir());
  void rememberFolder(props.path, storeDir());
  cleanup(() => {
    sessions.dispose();
    memory.save();
    branchFilesSignal()?.dispose();
    branchSessionsSignal()?.dispose();
    props.titleState.set(null);
  });
  const openFile = signal<string | null>(null);
  // The tree's file operations: what it asks for by a palette command, and
  // the count that makes it read the disk again at once after one.
  const treeRequest = signal<TreeRequest | null>(null);
  const treeRevision = signal(0);
  let treeAsk = 0;
  // The last file operation each, for mod+z in the tree.
  let fileUndo: (() => Promise<string | null>)[] = [];
  // This window's reading layout: the tree and sidebar widths, whether they
  // are open, and focus mode. Its folder remembers the sidebar's view.
  const layout = windowLayout(props.windowId);
  // In focus mode the toolbar hides; the top edge brings it back while the pointer rests there.
  // Entering or leaving focus mode hides it again.
  const toolbarRevealed = linkedSignal(() => {
    layout.focusMode();
    return false;
  });
  const sidebarView = signal<SidebarView | null>(null);
  const lastSidebarView = signal<SidebarView>("changes");
  let sidebarTouched = false;
  void readSidebarView(props.path, storeDir()).then((stored) => {
    if (!sidebarTouched && stored) {
      sidebarView.set(stored);
      lastSidebarView.set(stored);
    }
  });
  /** Opens `view`, or closes the sidebar when it is the open one (a toggling button). */
  const toggleSidebarView = (view: SidebarView) => {
    const next = sidebarView() === view ? null : view;
    sidebarTouched = true;
    sidebarView.set(next);
    if (next) lastSidebarView.set(next);
    writeSidebarView(props.path, storeDir(), next);
  };
  /** Opens `view`, keeping it open when it is already shown (a key or a command). */
  const openSidebarView = (view: SidebarView) => {
    sidebarTouched = true;
    sidebarView.set(view);
    lastSidebarView.set(view);
    writeSidebarView(props.path, storeDir(), view);
  };
  const closeSidebar = () => {
    sidebarTouched = true;
    sidebarView.set(null);
    writeSidebarView(props.path, storeDir(), null);
  };
  /** mod+alt+b: closes the sidebar, or opens the view it last showed. */
  const toggleSidebar = () => {
    if (sidebarView() !== null) closeSidebar();
    else openSidebarView(lastSidebarView());
  };
  const activeSession = computed((): FileSession | null => {
    const file = openFile();
    if (!file) return null;
    const branch = branchSessionsSignal();
    return branch ? branch.get(file) : sessions.get(file);
  });
  const agent = agentConfig(props.path);
  // Which annotations the panel, the code view and the tree show.
  const filter = signal<Filter>("all");
  const reveal = signal<Reveal | null>(null);
  // A heading a link in a Markdown file asked for, in the file it opened.
  const anchor = signal<(AnchorRequest & { file: string }) | null>(null);
  const goTo = signal<GoTo | null>(null);
  // The panel appears on demand; "Connect an agent" can open it with its instructions shown.
  const showConnect = signal(false);
  // A file opened from Quick Open or a link can be shown in the tree.
  const revealFile = signal<{ file: string; n: number } | null>(null);

  // What git says changed, followed while the folder is open: the tree marks it, the panel lists it.
  const git = gitIn(props.path);
  const changes = folderChanges(git, cachedChanges(props.path));
  // The switch is over once the new folder shows its tree and its changes,
  // from the cache at once or from the disk after it; the timing test holds
  // that to its budget (see `switchTiming`).
  const treeReady = signal(false);
  let settled = false;
  effect(() => {
    if (settled || !treeReady() || changes.result() === null) return;
    settled = true;
    // One tick later, so the commit that draws the tree and the changes is
    // part of what the switch cost.
    setTimeout(() => switchSettled(), 0);
  });
  const changeList = computed(() => {
    const r = changes.result();
    return r?.state === "ok" ? r.changes : [];
  });
  let rememberedChanges: ChangesResult | null = cachedChanges(props.path);
  effect(() => {
    const result = changes.result();
    if (result !== null && result !== rememberedChanges) {
      rememberedChanges = result;
      rememberChanges(props.path, result);
    }
  });
  const searchQuery = signal<string | null>(null);
  // Quick Open reads its file list on first use, and the tree keeps it current.
  const files = fileIndex(props.path, git);

  // The repository's worktrees and branches, for the location pill and picker.
  const repository = signal<RepositoryResult | null>(cachedRepository(props.path));
  let repositoryGeneration = 0;
  const readRepositoryNow = async () => {
    const mine = ++repositoryGeneration;
    const next = await readRepository(props.path);
    rememberRepository(props.path, next);
    if (mine === repositoryGeneration) repository.set(next);
  };
  void readRepositoryNow();

  // The location picker: the pill, Command+Shift+B and the palette open it.
  const choosingLocation = signal(false);
  // The recent folder picker.
  const choosingFolder = signal(false);

  // A branch read from git objects, in place of the working tree.
  const browsing = signal<BranchView | null>(null);
  const branchFilesSignal = signal<BranchFiles | null>(null);
  const branchSessionsSignal = signal<ReturnType<BranchFiles["sessions"]> | null>(null);
  const branchBase = signal<Base>(HEAD_BASE);
  const branchChangesResult = signal<ChangesResult | null>(null);
  // The open note's backlinks and unlinked mentions, kept in step with the vault.
  // Its outgoing links are read from the text shown: a branch's, or unsaved edits.
  const backlinks = backlinksFor(() => openFile(), () => props.path, {
    text: () => activeSession()?.value() ?? "",
    branch: () => branchFilesSignal(),
  });
  // Every base change starts a new read. A comparison for a base that is no
  // longer selected must not publish its files over the current one.
  let branchChangesGeneration = 0;
  const branchAhead = signal<number | null>(null);
  // The commit the branch changes are measured against, as git resolved it.
  const branchBaseSha = signal<string | null>(null);
  const branchMovedBy = signal(0);
  // A branch view goes back to the file the working tree was showing.
  const branchReturn = signal<{ file: string; line: number } | null>(null);
  const branchRoot = computed(() => browsing()?.root ?? props.path);
  const branchIndex = computed(() => branchFilesSignal()?.quickOpen() ?? null);
  const activeFiles = computed(() => branchIndex() ?? files);
  const branchSearch = computed(() => {
    const b = branchFilesSignal();
    return b ? branchSearchSource(b) : undefined;
  });

  // The annotations of the scope shown: the branch checked out, or the branch
  // being browsed read-only (from another worktree, say). The store is polled,
  // so a checkout, and what an agent changes over MCP, show without a restart.
  const notes = folderAnnotations(props.path, {
    dir: storeDir(),
    resolve: async (folder) => {
      const b = browsing();
      const base = await resolveScope(folder);
      return b ? branchScope(base, props.path, b.name, b.sha, b.short) : base;
    },
    // Copy reads each file from the scope being shown: the browsed branch at
    // its snapshot commit, the worktree's own branch from disk, and an older
    // or deleted branch from its commit.
    readText: async (relative, scope) => {
      const b = browsing();
      if (!b) return undefined;
      if (scope.kind === "repo" && scope.branch === b.name && scope.commit === b.sha) {
        const files = branchFilesSignal();
        if (!files) return null;
        const content = await readBranchFile(b.folder, relative, b.sha, files.blobs);
        return content.kind === "text" ? content.text : null;
      }
      const head = await resolveScope(props.path);
      if (scopeKey(scope) === scopeKey(head)) {
        const content = await readFileContent(absoluteIn(props.path, relative));
        return content.kind === "text" ? content.text : null;
      }
      return undefined;
    },
  });
  cleanup(() => notes.dispose());
  // Browsing a branch, or going back to the worktree, switches the set at once.
  effect(() => {
    browsing();
    void notes.refreshScope();
  });

  const branchChanges = {
    base: () => branchBase(),
    setBase(next: Base) {
      if (sameBase(next, branchBase())) return;
      branchBase.set(next);
      void loadBranchChanges();
    },
    result: () => branchChangesResult(),
  };

  /** The commit `base` names in the branch's folder, or why it names none. */
  const branchBaseCommit = async (base: Base, b: BranchView): Promise<{ sha: string } | { message: string }> => {
    try {
      if (base.kind === "head") return { sha: await GitRepo.resolve(b.folder, "HEAD") };
      if (base.kind === "commit") return { sha: await GitRepo.resolve(b.folder, base.rev) };
      const merge = await GitRepo.mergeBase(b.folder, b.sha, base.name);
      return merge ? { sha: merge } : { message: `No common history with ${base.name}` };
    } catch (e) {
      return { message: e instanceof Error ? e.message : String(e) };
    }
  };

  /** Reads what the branch changes against the base, for the Changes panel and the tree's marks. */
  const loadBranchChanges = async () => {
    const mine = ++branchChangesGeneration;
    const b = browsing();
    if (!b) return;
    const base = branchBase();
    // The last result is of another base or commit: nothing shows it as this one's.
    batch(() => {
      branchChangesResult.set(null);
      branchAhead.set(null);
      branchBaseSha.set(null);
    });
    const commit = await branchBaseCommit(base, b);
    if (mine !== branchChangesGeneration) return;
    if ("message" in commit) {
      branchChangesResult.set({ state: "error", message: commit.message });
      branchAhead.set(null);
      branchBaseSha.set(null);
      return;
    }
    try {
      const changes = await GitRepo.compare(b.folder, commit.sha, b.sha);
      if (mine !== branchChangesGeneration) return;
      const ahead = await GitRepo.ahead(b.folder, commit.sha, b.sha);
      if (mine !== branchChangesGeneration) return;
      const root = b.root;
      branchChangesResult.set({
        state: "ok",
        changes: changes.map((c) => {
          const from = relativePath(root, path.join(root, ...c.path.split("/")));
          return {
            path: from === c.path ? c.path : from,
            kind: c.kind as Change["kind"],
            ...(c.from ? { from: c.from } : {}),
          };
        }),
      });
      branchAhead.set(ahead);
      branchBaseSha.set(commit.sha);
    } catch (e) {
      if (mine !== branchChangesGeneration) return;
      branchChangesResult.set({ state: "error", message: e instanceof Error ? e.message : String(e) });
      branchAhead.set(null);
      branchBaseSha.set(null);
    }
  };

  // A branch shows its own comparison only: while that is being read, or when it
  // failed, it lists nothing rather than the checked-out worktree's changes.
  const activeChangeList = computed((): readonly Change[] => {
    if (!browsing()) return changeList();
    const r = branchChangesResult();
    return r?.state === "ok" ? r.changes : NO_CHANGES;
  });
  const activeChanged = computed(() => changesByPath(branchRoot(), activeChangeList()));
  const activeChangedFolders = computed(() => changedFolders(activeChanged(), branchRoot()));
  const branchBaseLabel = computed(() => {
    const base = branchBase();
    if (base.kind === "head") return "HEAD";
    return base.kind === "branch" ? base.name : base.rev;
  });
  const inVault = (() => {
    try {
      return Vault.locate(path.join(props.path, "note.md"), props.path).vault;
    } catch {
      return false;
    }
  })();
  const location = computed(() => {
    const b = browsing();
    const o = repository()?.overview;
    return locationLabel({
      folder: props.path,
      repo: o ? { root: o.root, mainRoot: o.mainRoot, branch: o.branch, short: o.short } : null,
      browsing: b ? { name: b.name, short: b.short, ahead: branchAhead() } : null,
      vault: inVault,
    });
  });
  /** What the location pill's tooltip says: the full path, its worktree and the commit. */
  const locationHint = () => {
    const overview = repository()?.overview;
    const shown = location();
    const lines = [shown.detail ? `${shown.name} · ${shown.detail}` : shown.name, props.path];
    if (overview) lines.push(`Worktree: ${overview.root}`);
    const branch = browsing();
    if (branch) lines.push(`Commit: ${branch.short}`);
    else if (overview) lines.push(`Commit: ${overview.short}`);
    return lines.join("\n");
  };
  /** The lines each listed file gained and lost, from the working tree or the browsed branch. */
  const changeStats = async (list: readonly Change[]): Promise<ChangeStats | null> => {
    const b = untracked(browsing);
    if (!b) return readStats(git, props.path, untracked(changes.base), list);
    const sha = untracked(branchBaseSha);
    if (!sha) return null;
    const of = gitIn(b.folder);
    const [prefix, numstat] = await Promise.all([of(["rev-parse", "--show-prefix"]), of(["diff", "--numstat", "-z", "-M", sha, b.sha])]);
    if (prefix.code !== 0 || numstat.code !== 0) return null;
    return statsOf(await GitParse.numstat(numstat.stdout, prefix.stdout.replace(/\n$/, "")), sha, untracked(branchAhead));
  };

  /** How git says the open file changed, if it did. */
  const openChange = () => {
    const file = openFile();
    return file ? (activeChanged().get(file.normalize("NFC")) ?? null) : null;
  };

  // The changed file whose diff is shown in place of the code view, by its path in the folder.
  const diffPath = signal<string | null>(null);
  // What the two columns of a side by side diff show: a revision and its short commit.
  const diffHeadings = computed(() => {
    const branch = browsing();
    if (!branch) return { old: baseName(changes.base()), new: "Working tree" };
    const sha = branchBaseSha();
    return {
      old: sha ? `${branchBaseLabel()} · ${sha.slice(0, 7)}` : branchBaseLabel(),
      new: `${branch.name} · ${branch.sha.slice(0, 7)}`,
    };
  });
  const diffIndex = computed(() => activeChangeList().findIndex((c) => c.path === diffPath()));
  // The diff was opened from a gutter mark in the file, at that change: back returns to the file.
  const markDiff = signal<{ path: string; oldStart: number; session: FileSession } | null>(null);
  const fromMark = computed(() => (markDiff()?.path === diffPath() ? markDiff() : null));
  effect(() => {
    const p = diffPath();
    untracked(() => {
      if (markDiff() && markDiff()!.path !== p) markDiff.set(null);
    });
  });
  // Why a branch's comparison says nothing about a file yet, or `null` when it does.
  const uncompared = (): string | null => {
    const r = branchChangesResult();
    if (!browsing() || r?.state === "ok") return null;
    return r?.state === "error" ? r.message : "Comparing…";
  };
  // Shown while it is in the list; a file no longer changed shows a note. A mark may be of unsaved edits
  // only, which git does not list.
  const diffChange = computed(
    (): Change | null =>
      activeChangeList()[diffIndex()] ?? (fromMark() ? { path: fromMark()!.path, kind: "modified" } : null),
  );
  // A view of its own for each file, kind of change and base.
  const diffKey = computed(() => {
    const c = diffChange();
    const branch = browsing();
    return c
      ? JSON.stringify([
          c.path,
          c.kind,
          c.from ?? null,
          branch ? [branch.sha, branchBaseSha()] : changes.base(),
        ])
      : null;
  });

  // The files with annotations the filter shows.
  const annotated = computed(
    () => new Set(notes.all().filter((a) => shownBy(filter(), a)).map((a) => absoluteIn(props.path, a.path))),
  );
  // Neither sent nor handled.
  const pending = computed(() => notes.all().filter((a) => a.status === "pending").length);

  // Every file with unsaved changes, shown in the header and under it.
  const unsaved = () => unsavedFiles();
  const unsavedSet = computed(() => new Set(unsaved().map((u) => u.file)));
  const conflictSet = computed(() => new Set(unsaved().filter((u) => u.conflict).map((u) => u.file)));
  // Opens when a file becomes unsaved and closes when none is; the user
  // closes it in between.
  const unsavedShown = { count: 0, open: false };
  const unsavedLength = computed(() => unsaved().length);
  const showUnsaved = linkedSignal(() => {
    const n = unsavedLength();
    if (n > unsavedShown.count) unsavedShown.open = true;
    if (n === 0) unsavedShown.open = false;
    unsavedShown.count = n;
    return unsavedShown.open;
  });
  const toggleUnsaved = () => {
    unsavedShown.open = !showUnsaved();
    showUnsaved.set(unsavedShown.open);
  };

  // "Copy for agent", and a short notice of what it did.
  const notice = signal<string | null>(null);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(noticeTimer));
  const showNotice = (text: string) => {
    clearTimeout(noticeTimer);
    notice.set(text);
    noticeTimer = setTimeout(() => notice.set(null), 3000);
  };
  let copying = false;
  const copy = async () => {
    if (copying) return;
    copying = true;
    try {
      showNotice(copyNotice(await copyForAgent(notes)));
    } finally {
      copying = false;
    }
  };
  const openRelative = () => {
    const file = openFile();
    if (file) void writeClipboard(relativePath(props.path, file));
  };
  const copyAbsolute = () => {
    const file = openFile();
    if (file) void writeClipboard(file);
  };

  /** Shows `file`; `line` is asked for (it is also where the file's state starts), and `history` records the visit. */
  const showFile = (
    file: string,
    options: {
      line?: number;
      column?: number;
      source?: boolean;
      anchor?: string | null;
      history?: boolean;
      selection?: SearchSelection;
      /** The text to start a missing file with, as unsaved edits created only on Save. */
      seed?: string;
    } = {},
  ) => {
    const branch = branchSessionsSignal();
    const session = branch ? branch.open(file) : sessions.open(file);
    if (!branch && options.seed !== undefined) {
      const seed = options.seed;
      void session.open.check().then(() => {
        if (session.open.missing() && !session.unsaved()) {
          session.startWith(seed);
          // A file asked for before it exists is meant to be written: its editor takes the text.
          session.setEditable(true);
        }
      });
    }
    if (options.line !== undefined) session.setTopLine(options.line);
    const line = options.line ?? session.topLine();
    batch(() => {
      diffPath.set(null);
      reveal.set(null);
      openFile.set(file);
      anchor.set(
        options.anchor ? { file, anchor: options.anchor, n: (anchor()?.n ?? 0) + 1 } : null,
      );
      goTo.set(
        options.line !== undefined
          ? {
              line: options.line,
              n: (goTo()?.n ?? 0) + 1,
              source: options.source,
              selection:
                options.selection ??
                (options.column !== undefined
                  ? { start: options.column, end: options.column }
                  : undefined),
            }
          : null,
      );
    });
    if (options.history === false) memory.touch(file);
    else memory.visit(file, line);
    props.trail.update(props.path, file, line);
  };

  // Back from a folder switch: the file it left there is shown again.
  const pendingVisit = props.trail.takePending(props.path);
  if (pendingVisit?.file) {
    setTimeout(() => {
      // A file opened in the meantime is the newer choice.
      if (openFile() === null) showFile(pendingVisit.file!, { line: pendingVisit.line });
    }, 0);
  }

  const disposeBranch = () => {
    branchSessionsSignal()?.dispose();
    branchFilesSignal()?.dispose();
    branchSessionsSignal.set(null);
    branchFilesSignal.set(null);
  };

  /** Browses `branch` read-only, from the commits in the worktree's git objects. */
  const browseBranch = async (branch: BranchInfo, options: { remote?: boolean } = {}) => {
    const folder = repository()?.overview?.root ?? props.path;
    const file = openFile();
    const line = activeSession()?.topLine() ?? 0;
    try {
      const tree = await readBranchTree(folder, folder, branch.name);
      const files = new BranchFiles(tree);
      const sessions = files.sessions();
      const previous = branchFilesSignal();
      const previousSessions = branchSessionsSignal();
      const view: BranchView = {
        name: branch.name,
        rev: branch.name,
        remote: branch.remote,
        sha: tree.sha,
        short: tree.short,
        subject: branch.commit.subject,
        folder,
        root: tree.root,
      };
      batch(() => {
        branchReturn.set(file ? { file, line } : null);
        browsing.set(view);
        props.titleState.set(`${view.name} (read-only)`);
        branchFilesSignal.set(files);
        branchSessionsSignal.set(sessions);
        branchMovedBy.set(0);
        branchAhead.set(null);
        openFile.set(null);
        diffPath.set(null);
        openFile.set(null);
      });
      previousSessions?.dispose();
      previous?.dispose();
      const current = repository()?.overview;
      branchBase.set(current?.branch ? { kind: "branch", name: current.branch } : { kind: "head" });
      await loadBranchChanges();
    } catch (e) {
      showNotice(`Cannot browse ${branch.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Goes back from a branch to the working tree, where the reader was. */
  const leaveBranch = () => {
    if (!browsing()) return;
    // A comparison still reading for the branch must not fill the panel after
    // it is gone.
    branchChangesGeneration++;
    const back = branchReturn();
    disposeBranch();
    batch(() => {
      browsing.set(null);
      branchChangesResult.set(null);
      branchAhead.set(null);
      branchBaseSha.set(null);
      branchMovedBy.set(0);
      branchReturn.set(null);
      diffPath.set(null);
      openFile.set(null);
      props.titleState.set(null);
    });
    if (back) showFile(back.file, { line: back.line });
  };

  /** Reads the branch again after it moved. */
  const refreshBranch = async () => {
    const b = browsing();
    if (!b) return;
    const file = openFile();
    const line = activeSession()?.topLine() ?? 0;
    const relative = file ? relativePath(b.root, file) : null;
    try {
      const tree = await readBranchTree(b.folder, b.root, b.rev);
      const files = new BranchFiles(tree);
      const sessions = files.sessions();
      const previous = branchFilesSignal();
      const previousSessions = branchSessionsSignal();
      batch(() => {
        browsing.set({ ...b, sha: tree.sha, short: tree.short });
        branchFilesSignal.set(files);
        branchSessionsSignal.set(sessions);
        branchMovedBy.set(0);
        openFile.set(null);
      });
      previousSessions?.dispose();
      previous?.dispose();
      if (relative && files.has(relative)) showFile(path.join(tree.root, ...relative.split("/")), { line });
      await loadBranchChanges();
    } catch (e) {
      showNotice(`Cannot refresh ${b.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /**
   * Switches the window to a worktree in place, remembering where it came
   * from. The folder changes in the frame of the click: the picker has
   * already closed, the toolbar shows the target's name at once, and the
   * tree, the changes and the file to keep open are read after it.
   */
  const switchWorktree = (worktree: WorktreeInfo, newWindow = false) => {
    if (worktree.missing) return;
    rememberPlace("worktree", worktree.path);
    if (newWindow) {
      openFolderInNewWindow(worktree.path);
      return;
    }
    if (worktree.path === props.path) return;
    const current = openFile();
    const line = activeSession()?.topLine() ?? 0;
    const relative = current ? relativePath(props.path, current) : null;
    props.trail.update(props.path, current, line);
    // The worktree the picker chose exists (git just listed it): no `stat`
    // stands between the choice and the window showing it.
    const switched = measureSwitch(() =>
      props.switchFolder ? props.switchFolder(worktree.path) : switchToFolder(worktree.path),
    );
    void switched.then(async (done) => {
      if (!done) {
        cancelSwitch();
        return;
      }
      props.trail.update(worktree.path, null, 0);
      if (!relative || relative === current || relative.startsWith("../")) return;
      // The same relative path stays open in the worktree when it exists there.
      const target = path.join(worktree.path, ...relative.split("/"));
      let isFile = false;
      try {
        isFile = (await fs.stat(target)).isFile();
      } catch {
        isFile = false;
      }
      await holdRestore();
      // A file opened here while the disk answered is the newer choice.
      if (!isFile || !props.trail.awaitingFile(worktree.path)) return;
      props.onRequest({ folder: worktree.path, file: target, line, column: 0, restore: true });
    });
  };

  /** Switches the window to a recent folder in place, or opens it in a new window. */
  const switchRecent = (folder: string, newWindow: boolean) => {
    if (newWindow) {
      openFolderInNewWindow(folder);
      return;
    }
    props.trail.update(props.path, openFile(), activeSession()?.topLine() ?? 0);
    void measureSwitch(() => (props.switchFolder ? props.switchFolder(folder) : switchToFolder(folder))).then((done) => {
      if (done) props.trail.update(folder, null, 0);
      else cancelSwitch();
    });
  };

  /** A real checkout, after confirming it; git's own errors are shown. */
  const performCheckout = async (branch: string) => {
    const overview = repository()?.overview;
    const folder = overview?.root ?? props.path;
    const at = gitIn(folder);
    const other = otherWorktreeFor(overview ?? null, branch, folder);
    if (other) {
      const choice = await redirectToWorktree(branch, other);
      if (choice === "switch") {
        if (browsing()) leaveBranch();
        switchWorktree(other);
      } else if (choice === "window") {
        if (browsing()) leaveBranch();
        openFolderInNewWindow(other.path);
      }
      return;
    }
    const dirty = await readChanges(at, HEAD_BASE);
    if (dirty.state === "ok" && dirty.changes.length > 0) {
      const choice = await refuseDirty(branch, dirty.changes);
      if (choice === "changes") {
        if (browsing()) leaveBranch();
        openSidebarView("changes");
      }
      return;
    }
    if (!(await confirmCheckout(branch, folder))) return;
    const result = await checkoutBranch(at, branch);
    if (!result.ok) {
      await showGitError("Checkout failed", result.message);
      return;
    }
    if (browsing()) leaveBranch();
    await GitRepo.forget(folder);
    await readRepositoryNow();
    // The checkout is noticed at once, not at the next poll.
    await notes.refreshScope();
  };

  /** The picker chose a branch: remember it and browse it read-only. */
  const chooseBranch = (branch: BranchInfo, options: { newWindow?: boolean; compare?: boolean } = {}) => {
    rememberPlace(branch.remote ? "remote" : "branch", branch.name);
    if (options.newWindow) {
      openFolderInNewWindow(props.path, branch.name, options.compare === true);
      return;
    }
    void browseBranch(branch).then(() => {
      if (options.compare && browsing()) openSidebarView("changes");
    });
  };

  // While a branch is browsed, git is asked now and then whether it moved.
  effect(() => {
    const b = browsing();
    if (!b) return;
    const timer = setInterval(() => {
      void GitRepo.head(b.folder, b.rev).then(async (head) => {
        if (head.sha === b.sha || browsing()?.sha !== b.sha) return;
        const moved = await GitRepo.ahead(b.folder, b.sha, head.sha).catch(() => 0);
        branchMovedBy.set(moved);
      }).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  });

  // A path the system or the command line handed the app: its folder is
  // open here, so show the file at its line and select it in the tree.
  let handledRequest: OpenTarget | null = null;
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  effect(() => {
    const request = props.request();
    if (!request || request === handledRequest) return;
    handledRequest = request;
    // After the views are mounted: showing a file inside the render pass that
    // starts them leaves the editor without its text.
    setTimeout(() => {
      if (disposed || props.request() !== request) return;
      // A file, a diff or a branch chosen while the disk answered is newer.
      if (request.restore && (openFile() !== null || diffPath() !== null || browsing() !== null)) {
        props.onRequest(null);
        return;
      }
      if (request.branch) {
        void (async () => {
          const result = repository() ?? (await readRepository(props.path));
          const found =
            result.overview?.branches.find((b) => b.name === request.branch) ??
            result.overview?.remotes.find((b) => b.name === request.branch);
          if (found) {
            await browseBranch(found);
            if (request.compare && browsing()) openSidebarView("changes");
          } else showNotice(`Cannot browse ${request.branch}`);
          props.onRequest(null);
        })();
        return;
      }
      if (request.file) {
        showFile(request.file, {
          line: request.line,
          column: request.column,
          // A line or column names a place in the source; a file opened
          // without one keeps Markdown rendered.
          source: request.explicit === true,
          seed: request.seed,
        });
        revealFile.update((r) => ({ file: request.file!, n: (r?.n ?? 0) + 1 }));
      }
      props.onRequest(null);
    }, 0);
  });

  // Opening requests reuse a window by its folder, and bring it forward.
  cleanup(
    registerOpenWindow({
      folder: () => props.path,
      open: (target) => props.onRequest(target),
      focus: () => Window.get(props.windowId)?.focus(),
    }),
  );

  /** Opens `file` (a press in the tree); says whether it did. */
  const open = async (file: string): Promise<boolean> => {
    if (file !== openFile()) showFile(file);
    return true;
  };

  /** Reads the tree again now, after an operation. */
  const refreshAfterFileOp = () => {
    treeRevision.update((n) => n + 1);
    backlinks.refresh();
  };

  /**
   * Follows a rename or move the app made: open sessions, where each file was
   * left, recent files and back/forward, annotations, the open file and the
   * trees of the vault all name the new path.
   */
  const followMove = (from: string, to: string) => {
    const previousOpen = openFile();
    const previousLine = activeSession()?.topLine() ?? 0;
    sessions.relocate(from, to);
    memory.relocate(from, to);
    const fromRelative = relativeTo(props.path, from);
    const toRelative = relativeTo(props.path, to);
    if (fromRelative !== null && toRelative !== null) notes.movePath(fromRelative, toRelative);
    const nextOpen = previousOpen ? remapPath(previousOpen, from, to) : null;
    if (nextOpen && nextOpen !== previousOpen) batch(() => openFile.set(nextOpen));
    const current = openFile();
    if (current) props.trail.update(props.path, current, activeSession()?.topLine() ?? previousLine);
    refreshAfterFileOp();
  };

  /** Renames or moves an entry, and remembers the reverse for mod+z in the tree. */
  const applyRename = async (from: string, to: string, remember = true): Promise<string | null> => {
    // A note renamed in a vault: prepare the links that point at it, show how
    // many there are, then write them only once the file has moved. A failed
    // rename drops the prepared text, so every link stays as it was.
    const note = /\.(md|markdown)$/i.test(from) && /\.(md|markdown)$/i.test(to);
    const links = note ? vaultFor(props.path, from) : null;
    links?.pauseRefresh();
    const plan = links ? await links.prepareRenameLinks(from, to) : null;
    let update = false;
    if (links && plan && plan.links > 0 && note) {
      const oldName = path.basename(from).replace(/\.(md|markdown)$/i, "");
      // After the rename's input has closed: the Return that submitted it must
      // not reach the dialog that asks about the links.
      await new Promise((resolve) => setTimeout(resolve, 50));
      update = await offerLinkUpdate(plan.links, oldName);
    }
    const error = await renameEntry(props.path, from, to);
    if (error) {
      if (plan) links?.discardRenameLinks(plan.id);
      links?.resumeRefresh();
      links?.release();
      return error;
    }
    if (plan) {
      if (update) await links?.applyRenameLinks(plan.id);
      else links?.discardRenameLinks(plan.id);
      if (update) links?.refresh();
    }
    followMove(from, to);
    if (remember) {
      fileUndo.push(async () => {
        const undone = await applyRename(to, from, false);
        if (!undone) showNotice(`Undid the move of ${path.basename(to)}`);
        return undone;
      });
    }
    links?.resumeRefresh();
    links?.release();
    return null;
  };

  /** Creates a file and opens it in edit mode, as New File does. */
  const createNewFile = async (file: string): Promise<string | null> => {
    const error = await createFileOnDisk(props.path, file);
    if (error) return error;
    const session = sessions.open(file);
    await session.open.check();
    showFile(file);
    session.setEditable(true);
    fileUndo.push(async () => {
      const undone = await removeForUndo(file);
      if (!undone) showNotice(`Undid the new file ${path.basename(file)}`);
      return undone;
    });
    refreshAfterFileOp();
    return null;
  };

  /** Creates a folder, as New Folder does. */
  const createNewFolder = async (folder: string): Promise<string | null> => {
    const error = await createFolderOnDisk(props.path, folder);
    if (error) return error;
    fileUndo.push(async () => {
      const undone = await removeForUndo(folder);
      if (!undone) showNotice(`Undid the new folder ${path.basename(folder)}`);
      return undone;
    });
    refreshAfterFileOp();
    return null;
  };

  /** Copies an entry to `target`, as Duplicate does. */
  const duplicateTree = async (from: string, target: string): Promise<string | null> => {
    const error = await duplicateEntry(props.path, from, target);
    if (error) return error;
    fileUndo.push(async () => {
      const undone = await removeForUndo(target);
      if (!undone) showNotice(`Undid the copy of ${path.basename(from)}`);
      return undone;
    });
    refreshAfterFileOp();
    return null;
  };

  /** Duplicates the open file beside itself (the palette's Duplicate File). */
  const duplicateOpenFile = async () => {
    const file = openFile();
    if (!file) return;
    const dir = path.dirname(file);
    let isFolder = false;
    try {
      isFolder = (await fs.stat(file)).isDirectory();
    } catch {
      isFolder = false;
    }
    let names: string[] = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      names = [];
    }
    const target = path.join(dir, copyName(path.basename(file), isFolder, names));
    const error = await duplicateTree(file, target);
    showNotice(error ?? `Duplicated as ${path.basename(target)}`);
  };

  /**
   * Deletes an entry to the system trash, after the confirmation that names
   * it (and any unsaved changes it holds). Undo puts it back where the
   * platform's trash can; otherwise mod+z says it cannot.
   */
  const removeTree = async (
    target: string,
    options: { confirm: boolean; undoable: boolean } = { confirm: true, undoable: true },
  ): Promise<{ error: string | null; cancelled?: boolean }> => {
    const name = path.basename(target);
    const affected = sessions.all().filter((session) => isAtOrUnder(session.file, target));
    const unsaved = affected.filter((session) => session.unsaved());
    // A file with unsaved changes always asks, even when deleting asks nothing.
    if ((options.confirm && confirmDelete()) || unsaved.length > 0) {
      const changes =
        unsaved.length === 0
          ? ""
          : unsaved.length === 1
            ? ` ${path.basename(unsaved[0].file)} has unsaved changes that will be lost.`
            : ` ${unsaved.length} files with unsaved changes will lose them.`;
      const noRestore = canRestoreFromTrash() ? "" : " This platform's trash cannot put it back from Comonad.";
      const { action } = await AlertDialog.show({
        title: `Delete ${name}?`,
        description: `${changes} It goes to the system trash.${noRestore}`,
        actions: [
          { id: "cancel", label: "Cancel", role: "cancel" },
          { id: "delete", label: "Delete", role: "destructive" },
        ],
        closeOnEscape: true,
      });
      if (action !== "delete") return { error: null, cancelled: true };
    }
    const result = await deleteEntry(props.path, target);
    if (result.error) return { error: result.error };
    for (const session of affected) session.dispose();
    const shown = openFile();
    if (shown && isAtOrUnder(shown, target)) {
      batch(() => {
        openFile.set(null);
        diffPath.set(null);
      });
    }
    if (options.undoable) {
      fileUndo.push(async () => {
        const error = await restoreEntry(props.path, target, result.trashId);
        if (!error) {
          refreshAfterFileOp();
          showNotice(`Restored ${name}`);
        }
        return error;
      });
    }
    refreshAfterFileOp();
    return { error: null };
  };

  /** Takes a new or copied entry back, for that operation's undo. */
  const removeForUndo = async (target: string): Promise<string | null> => {
    const result = await removeTree(target, { confirm: false, undoable: false });
    if (result.cancelled) return "Nothing was deleted.";
    return result.error;
  };

  /** mod+z in the tree: the last file operation, undone. */
  const undoFileOperation = async (): Promise<string | null> => {
    const entry = fileUndo.pop();
    if (!entry) return "Nothing to undo.";
    const error = await entry();
    if (error) fileUndo.push(entry);
    return error;
  };

  /** Copies the selected entry's path, absolute or from the folder. */
  const copyTreePath = (target: string, relative: boolean) => {
    const text = relative ? relativeTo(props.path, target) ?? target : target;
    void writeClipboard(text);
    showNotice(`Copied ${text}`);
  };

  /** Shows the selected entry in the system's file manager. */
  const revealTree = async (target: string) => {
    const error = await revealEntry(target);
    if (error) showNotice(error);
  };

  /** Asks the tree for an inline name for a palette command. */
  const askTree = (kind: TreeRequest["kind"]) => {
    layout.treeOpen.set(true);
    const file = openFile();
    const dir = file ? path.dirname(file) : props.path;
    treeRequest.set({ kind, dir, ...(kind === "rename" && file ? { path: file } : {}), n: ++treeAsk });
  };

  /** Deletes the open file (the palette's Delete File). */
  const deleteOpenFile = async () => {
    const file = openFile();
    if (!file) return;
    const result = await removeTree(file);
    if (result.error) showNotice(result.error);
  };

  // The file a cross-file link opened, until its heading's line is known: the
  // history entry moves there instead of keeping the top line the file opened at.
  let awaitingAnchor: string | null = null;

  /** Opens `file` from a link in a Markdown file, then goes to its heading `heading`. */
  const openLinked = async (file: string, heading: string | null) => {
    // A link to the same file is a step of its own: the heading visit is added
    // after the top it was followed from, not moved over it.
    const sameFile = file === openFile();
    awaitingAnchor = heading && !sameFile ? file : null;
    showFile(file, { anchor: heading, history: sameFile ? false : undefined });
  };

  /** A Markdown heading was gone to: a link's own history step, or the line of the file a link opened. */
  const anchorLine = (file: string, line: number | null) => {
    if (awaitingAnchor === file) {
      awaitingAnchor = null;
      if (line !== null) memory.moveCurrent(file, line);
      return;
    }
    if (line !== null) memory.visit(file, line);
  };

  /** Shows the diff of a changed file (a press in the Changes panel). */
  const showDiff = async (p: string) => {
    batch(() => {
      markDiff.set(null);
      diffPath.set(p);
    });
  };
  /** Shows the diff of the session's file at the change a gutter mark stands for. */
  const openMark = (session: FileSession, oldStart: number) => {
    const p = relativePath(branchRoot(), session.file);
    batch(() => {
      markDiff.set({ path: p, oldStart, session });
      diffPath.set(p);
    });
  };
  // What the code view's change marks are measured against: the Changes panel's base.
  const compare: Compare = {
    git,
    get folder() {
      return branchRoot();
    },
    base: () => {
      if (browsing()) {
        const sha = branchBaseSha();
        return sha ? { kind: "commit", rev: sha } : null;
      }
      return changes.result()?.state === "not-repo" ? null : changes.base();
    },
    label: () => baseName(browsing() ? branchBase() : changes.base()),
    browsing: () => browsing() !== null,
    from: (relative) => activeChangeList().find((c) => c.path === relative)?.from,
  };
  const stepFile = (step: 1 | -1) => {
    const next = activeChangeList()[diffIndex() + step];
    if (next) diffPath.set(next.path);
  };
  /** Opens the diff's file in the code view at `line`. */
  const openAt = (p: string, line: number) => {
    showFile(path.join(branchRoot(), ...p.split("/")), { line, source: true });
  };

  const select = async (a: Annotation) => {
    const file = absoluteIn(branchRoot(), a.path);
    showFile(file, { line: a.range.start.line, source: true });
    reveal.update((r) => ({ id: a.id, n: (r?.n ?? 0) + 1 }));
  };

  /** Goes back or forward in the history: through files, then through folders. */
  const stepHistory = (delta: 1 | -1) => {
    // Back from a mark's diff: the file again, at the line it was left at.
    if (delta === -1 && untracked(fromMark)) {
      batch(() => {
        goTo.set(null);
        diffPath.set(null);
      });
      return;
    }
    const location = memory.step(delta);
    if (location) {
      showFile(location.file, { line: location.line, history: false });
      return;
    }
    const visit = props.trail.step(delta);
    if (!visit) return;
    props.trail.setPending(visit);
    void measureSwitch(() =>
      props.switchFolder ? props.switchFolder(visit.folder) : switchToFolder(visit.folder),
    ).then((done) => {
      if (!done) cancelSwitch();
    });
  };
  /** Whether Back or Forward has somewhere to go: a file, or a folder. */
  const canStep = (delta: 1 | -1) =>
    delta < 0
      ? memory.canBack() || props.trail.index() > 0
      : memory.canForward() || props.trail.index() < props.trail.history().length - 1;
  // What vim's :e, :q, ctrl+o and ctrl+i do in this window.
  setVimApp(props.windowId, {
    openFile: async (asked, from) => {
      const candidates = path.isAbsolute(asked)
        ? [asked]
        : [path.join(untracked(branchRoot), asked), path.join(path.dirname(from), asked)];
      for (const candidate of candidates) {
        const found = await fs.stat(candidate).then((s) => s.isFile(), () => false);
        if (!found) continue;
        wantVimFocus();
        showFile(candidate, { source: true });
        return null;
      }
      return `Can't find file "${asked}"`;
    },
    close: () => (untracked(diffPath) === null ? openFile.set(null) : diffPath.set(null)),
    history: (delta) => {
      wantVimFocus();
      stepHistory(delta);
    },
    jumped: (file, from, to) => {
      memory.visit(file, from);
      memory.visit(file, to);
    },
    escape: () => layout.focusMode.set(false),
  });
  cleanup(() => setVimApp(props.windowId, null));
  keymap.bind("mod+[", () => stepHistory(-1), { when: "always", overFocused: true });
  keymap.bind("mod+]", () => stepHistory(1), { when: "always", overFocused: true });
  // ctrl+- and ctrl+shift+- on macOS; alt+left and alt+right elsewhere,
  // where ctrl+- is zoom out.

  // Recent files: ctrl+tab opens the switcher; while ctrl is held, tab moves
  // the selection; letting ctrl go opens it. A quick tap opens the previous file.
  const switchOpen = signal(false);
  const switchIndex = signal(0);
  const recentFiles = computed(() => memory.recent());
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  let releasesSeen = false;
  cleanup(() => clearTimeout(switchTimer));
  const closeSwitcher = () => {
    clearTimeout(switchTimer);
    switchTimer = undefined;
    switchOpen.set(false);
  };
  const chooseSwitch = (index = untracked(switchIndex)) => {
    if (!untracked(switchOpen)) return;
    const file = recentFiles()[index];
    closeSwitcher();
    if (file) showFile(file);
  };
  // A quick ctrl+tab tap has no key release under the headless engine: it
  // opens the selection after a moment. On a desktop, the key releases heard
  // by onKeyUp open it as ctrl comes up instead.
  const later = () => {
    clearTimeout(switchTimer);
    if (releasesSeen) return;
    switchTimer = setTimeout(() => {
      switchTimer = undefined;
      if (untracked(switchOpen)) chooseSwitch();
    }, 450);
  };
  const moveSwitcher = (step: 1 | -1) => {
    const n = recentFiles().length;
    if (n === 0) return;
    if (!untracked(switchOpen)) {
      switchIndex.set(step === 1 ? Math.min(1, n - 1) : n - 1);
      switchOpen.set(true);
    } else {
      switchIndex.update((i) => (i + step + n) % n);
    }
    later();
  };
  // The reverse of "Switch to Recent File": the same action without a row of its own.
  keymap.bind("ctrl+shift+tab", () => moveSwitcher(-1), { when: "always", repeat: true });
  // A window that loses the focus invents no key releases: choose as if ctrl came up.
  effect(() => {
    if (lifecycle() !== "active" && untracked(switchOpen)) chooseSwitch();
  });
  effect(() => {
    if (!switchOpen()) return;
    return keymap.bind(
      {
        enter: () => chooseSwitch(),
        escape: () => closeSwitcher(),
      },
      { when: "always", overFocused: true },
    );
  });

  // Code structure: the folder's symbol index, and going to definitions and
  // references by name. A branch is indexed from its git objects.
  const indexes = folderIndexes();
  cleanup(() => indexes.dispose());
  const shownIndex = () => indexes.get(browsing()?.folder ?? props.path, browsing()?.sha ?? "");
  const codeLinks = codeLinksFor({
    shown: () => sidebarView() === "backlinks",
    structure: () => openStructure(props.windowId),
    relative: (file) => relativeTo(untracked(branchRoot), file) ?? "",
    index: () => untracked(shownIndex),
  });
  const structureNavigation = navigation({
    windowId: props.windowId,
    root: () => untracked(branchRoot),
    rev: () => untracked(browsing)?.sha ?? "",
    indexes,
    open: (file, line, column) => showFile(file, { line, column, source: true }),
    notice: showNotice,
  });
  const goToDefinition = (at?: { line: number; column: number }) =>
    void structureNavigation.definition(at).catch((e) => console.warn("definition", e));
  /** The open code file has a syntax tree. */
  const structured = () => diffPath() === null && (openStructure(props.windowId)?.language() ?? "") !== "";
  const namesKnown = () => structured() && openStructure(props.windowId)?.language() !== "markdown";
  // Indexed in the background once a file with names is open, so the first
  // question does not wait for it.
  effect(() => {
    if (!namesKnown()) return;
    browsing();
    untracked(shownIndex);
  });
  cleanup(
    bindCommands(
      [
        {
          id: "outline.show",
          title: "Show Outline",
          category: "Go",
          run: () => openSidebarView("outline"),
        },
        {
          id: "go.symbolInFile",
          title: "Go to Symbol in File…",
          category: "Go",
          key: "mod+shift+o",
          keyOptions: { when: "always", overFocused: true },
          when: structured,
          run: (windowId) => openPalette("symbols", windowId),
        },
        {
          id: "go.symbolInFolder",
          title: "Go to Symbol in Folder…",
          category: "Go",
          key: "mod+t",
          keyOptions: { when: "always", overFocused: true },
          run: (windowId) => openPalette("folderSymbols", windowId),
        },
        {
          id: "go.definition",
          title: "Go to Definition (by name)",
          category: "Go",
          key: "f12",
          keyOptions: { when: "always", overFocused: true },
          when: namesKnown,
          run: () => goToDefinition(),
        },
        {
          id: "go.references",
          title: "Find References (by name)",
          category: "Go",
          key: "shift+f12",
          keyOptions: { when: "always", overFocused: true },
          when: namesKnown,
          run: () => void structureNavigation.references().catch((e) => console.warn("references", e)),
        },
      ],
      props.windowId,
    ),
  );

  cleanup(
    bindCommands([
      {
        id: "location.switch",
        title: "Switch Branch or Worktree…",
        category: "Go",
        key: "mod+shift+b",
        keyOptions: { when: "always", overFocused: true },
        run: () =>
          batch(() => {
            choosingFolder.set(false);
            choosingLocation.set(true);
          }),
      },
      {
        id: "folder.switch",
        title: "Switch Folder…",
        category: "Go",
        key: SWITCH_FOLDER_KEY,
        keywords: ["recent", "project", "folder", "open recent"],
        keyOptions: { when: "always", overFocused: true },
        run: () =>
          batch(() => {
            closePalette();
            choosingLocation.set(false);
            choosingFolder.set(true);
          }),
      },
      {
        id: "branch.back",
        title: "Back to Working Tree",
        category: "Go",
        key: "escape",
        keyOptions: { when: "always", overFocused: true },
        when: () => browsing() !== null,
        run: leaveBranch,
      },
      {
        id: "branch.checkout",
        title: "Checkout Branch…",
        category: "Go",
        when: () => browsing() !== null,
        run: () => {
          const b = browsing();
          if (b) void performCheckout(b.name);
        },
      },
      {
        id: "annotations.copy",
        title: "Copy Annotations for Agent",
        category: "Annotations",
        key: COPY_KEY,
        keyOptions: { when: "always" },
        run: () => void copy(),
      },
      {
        id: "view.tree",
        title: "Toggle File Tree",
        category: "View",
        key: "mod+b",
        keyOptions: { when: "always", overFocused: true },
        run: () => layout.treeOpen.update((open) => !open),
      },
      {
        id: "view.sidebar",
        title: "Toggle Right Sidebar",
        category: "View",
        key: "mod+alt+b",
        keyOptions: { when: "always", overFocused: true },
        run: toggleSidebar,
      },
      {
        id: "view.focus",
        title: "Toggle Focus Mode",
        category: "View",
        displayKey: `${keymap.label("mod+k")} Z`,
        windowId: props.windowId,
        run: () => layout.focusMode.update((on) => !on),
      },
      {
        id: "annotations.show",
        title: "Show Annotations Panel",
        category: "Annotations",
        key: "mod+shift+a",
        keyOptions: { when: "always" },
        run: () => openSidebarView("annotations"),
      },
      {
        id: "annotations.connect",
        title: "Connect an Agent",
        category: "Annotations",
        run: () => batch(() => {
          openSidebarView("annotations");
          showConnect.set(true);
        }),
      },
      {
        id: "backlinks.show",
        title: "Show Backlinks",
        category: "Backlinks",
        key: "mod+shift+l",
        keyOptions: { when: "always" },
        when: () => openFile() !== null,
        run: () => openSidebarView("backlinks"),
      },
      {
        id: "changes.show",
        title: "Show Changes",
        category: "Changes",
        key: "mod+shift+g",
        keyOptions: { when: "always" },
        run: () => openSidebarView("changes"),
      },
      {
        id: "search.files",
        title: "Search in Files",
        category: "Search",
        key: "mod+shift+f",
        keyOptions: { when: "always" },
        run: () => openSidebarView("search"),
      },
      {
        id: "history.back",
        title: "Go Back",
        category: "Go",
        key: BACK_KEY,
        keyOptions: { when: "always", overFocused: true },
        run: () => stepHistory(-1),
      },
      {
        id: "history.forward",
        title: "Go Forward",
        category: "Go",
        key: FORWARD_KEY,
        keyOptions: { when: "always", overFocused: true },
        run: () => stepHistory(1),
      },
      {
        id: "switch.recent",
        title: "Switch to Recent File",
        category: "Go",
        key: "ctrl+tab",
        keyOptions: { when: "always", repeat: true },
        run: () => moveSwitcher(1),
      },
      {
        id: "go.toLine",
        title: "Go to Line…",
        category: "Go",
        key: "ctrl+g",
        keyOptions: { when: "always", overFocused: true },
        when: () => openFile() !== null && diffPath() === null,
        run: (windowId) => openPalette("line", windowId),
      },
      {
        id: "file.new",
        title: "New File",
        category: "File",
        when: () => browsing() === null,
        run: () => askTree("new-file"),
      },
      {
        id: "file.rename",
        title: "Rename File",
        category: "File",
        when: () => browsing() === null && openFile() !== null,
        run: () => askTree("rename"),
      },
      {
        id: "file.duplicate",
        title: "Duplicate File",
        category: "File",
        when: () => browsing() === null && openFile() !== null,
        run: () => void duplicateOpenFile(),
      },
      {
        id: "file.delete",
        title: "Delete File",
        category: "File",
        when: () => browsing() === null && openFile() !== null,
        run: () => void deleteOpenFile(),
      },
      {
        id: "file.reveal",
        title: "Reveal Open File in Tree",
        category: "File",
        when: () => openFile() !== null,
        run: () => {
          const file = openFile();
          if (file) revealFile.update((r) => ({ file, n: (r?.n ?? 0) + 1 }));
        },
      },
      {
        id: "file.copyRelativePath",
        title: "Copy Relative Path",
        category: "File",
        when: () => openFile() !== null,
        run: openRelative,
      },
      {
        id: "file.copyAbsolutePath",
        title: "Copy Absolute Path",
        category: "File",
        when: () => openFile() !== null,
        run: copyAbsolute,
      },
    ], props.windowId),
  );

  // Command+K starts this window's chord: Command+K Z toggles its focus mode,
  // Command+K V splits a Markdown preview, and Command+K alone wraps the
  // selection in a link when the Markdown source has one. In the main window,
  // otherwise, it still opens the palette, as its former alias did.
  const paletteChord = signal(false);
  let chordTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(chordTimer));
  const startChord = () => {
    clearTimeout(chordTimer);
    paletteChord.set(true);
    chordTimer = setTimeout(() => {
      if (!untracked(paletteChord)) return;
      paletteChord.set(false);
      // A selection in a Markdown source becomes a link (Obsidian's Command+K).
      if (commands.run("markdown.link", props.windowId)) return;
      // A changed or removed palette shortcut takes this fallback with it.
      if (hasEntry(keybindings(), "palette.commands")) return;
      openPalette("commands", props.windowId);
    }, 500);
  };
  // The chord is a command of its own, so keybindings.json changes its key too.
  cleanup(
    bindCommands(
      [
        {
          id: "palette.chord",
          title: "Show All Commands (Command+K)",
          category: "View",
          hidden: true,
          key: PALETTE_ALIAS_KEY,
          keyOptions: { when: "always", overFocused: true },
          remember: false,
          run: startChord,
        },
      ],
      props.windowId,
    ),
  );
  effect(() => {
    if (!paletteChord()) return;
    return keymap.bind(
      {
        z: () => {
          clearTimeout(chordTimer);
          paletteChord.set(false);
          layout.focusMode.update((on) => !on);
        },
        v: () => {
          clearTimeout(chordTimer);
          paletteChord.set(false);
          commands.run("markdown.split", props.windowId);
        },
        escape: () => {
          clearTimeout(chordTimer);
          paletteChord.set(false);
        },
      },
      { when: "always", overFocused: true },
    );
  });

  // Escape leaves focus mode; the tree, the sidebar and the toolbar come back as they were.
  effect(() => {
    if (!layout.focusMode()) return;
    return keymap.bind("escape", () => layout.focusMode.set(false), { when: "always", overFocused: true });
  });

  return (
    <View
      class="flex-1 bg-window"
      onKeyUp={(e) => {
        // A key release is heard: on a desktop, wait for ctrl itself to come up.
        releasesSeen = true;
        if (!switchOpen()) return;
        clearTimeout(switchTimer);
        switchTimer = undefined;
        if (!e.modifiers.control) chooseSwitch();
      }}
      onMouseUp={(e) => {
        if (e.button === "back") stepHistory(-1);
        else if (e.button === "forward") stepHistory(1);
      }}
    >
      <If when={!layout.focusMode() || toolbarRevealed()}>
        {/* The window's title bar too where the system's is hidden: it drags the window and clears its controls. */}
        <View
          testID="toolbar"
          desktop={{ windowDrag: true }}
          style={{ paddingLeft: titleBar().left ? titleBar().left + 6 : 14 }}
          class={`h-10 flex-row items-center gap-2 border-b border-border bg-chrome pr-2.5 ${
            layout.focusMode() ? "absolute left-0 right-0 top-0 z-20 shadow-sm" : ""
          }`}
          onMouseLeave={() => layout.focusMode() && toolbarRevealed.set(false)}
        >
          <IconButton
            testID="toggle-tree"
            name="panel-left"
            label="File tree"
            shortcut="mod+b"
            pressed={layout.treeOpen()}
            quiet
            onPress={() => layout.treeOpen.update((open) => !open)}
          />
          <Button
            testID="location-pill"
            accessibilityLabel="Switch branch or worktree"
            onPress={() => choosingLocation.set(true)}
            tooltip={
              <Tooltip delay={300}>
                <View class="max-w-[560px] rounded-md border border-border bg-popover px-2 py-1 shadow-md">
                  <Text testID="location-hint" class="text-(length:--text-xs) leading-[1.4286] text-popover-foreground">{locationHint()}</Text>
                </View>
              </Tooltip>
            }
            class={`h-7 min-w-0 flex-row items-center gap-[7px] overflow-hidden rounded-[7px] border pl-[9px] pr-2 hover:bg-accent ${
              choosingLocation() ? "border-primary" : "border-border"
            } ${browsing() || choosingLocation() ? "bg-accent" : "bg-background"}`}
            style={{ flexShrink: 1, maxWidth: 440 }}
          >
            <Icon
              testID="location-kind"
              name={browsing() ? "eye" : repository()?.overview ? "git-branch" : "book"}
              tone="muted"
              size={iconSize() * 0.875}
              class="flex-none"
            />
            <Text
              testID="location-branch-name"
              class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground"
              // A long name keeps room to be told apart; a short one takes only its own.
              style={{ flexShrink: 1, minWidth: Math.min(72, location().name.length * 6), textOverflow: "ellipsis-middle" }}
            >
              <Text testID="location-branch-foreground" class="text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground">{location().name}</Text>
            </Text>
            <If when={location().detail !== ""}>
              <If
                when={browsing()}
                else={
                  <Text
                    testID="folder-path"
                    class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-muted-foreground"
                    style={{ flexShrink: 10, minWidth: 40, maxWidth: 220, textOverflow: "ellipsis-middle" }}
                  >
                    <Text testID="folder-path-foreground" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{location().detail}</Text>
                  </Text>
                }
              >
                <Text testID="location-read-only" class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-muted-foreground" style={{ flexShrink: 10, minWidth: 40 }}>
                  {location().detail}
                </Text>
              </If>
            </If>
            <Icon testID="location-chevron" name={choosingLocation() ? "chevron-up" : "chevron-down"} size={iconSize() * 0.875} class="flex-none" />
          </Button>
          <View class="ml-1 flex-row gap-0.5">
            <IconButton
              testID="history-back"
              name="chevron-left"
              label="Go Back"
              shortcut={BACK_KEY}
              disabled={!canStep(-1)}
              onPress={() => stepHistory(-1)}
            />
            <IconButton
              testID="history-forward"
              name="chevron-right"
              label="Go Forward"
              shortcut={FORWARD_KEY}
              disabled={!canStep(1)}
              onPress={() => stepHistory(1)}
            />
          </View>
          <View class="min-w-0 flex-1 flex-row items-center justify-center overflow-hidden" style={{ flexBasis: 0, minWidth: 0 }}>
            <Button
              testID="go-to-file"
              accessibilityLabel="Go to file"
              onPress={() => openPalette("files", props.windowId)}
              class="h-7 flex-row items-center gap-1.5 rounded-md px-2 hover:bg-accent"
            >
              <Text class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">Go to file</Text>
              <KeyCap label={keymap.label(QUICK_OPEN_KEY)} />
            </Button>
          </View>
          <If when={notice()}>
            {(text) => (
              <Text testID="copy-notice" class="rounded-sm bg-muted px-2 py-0.5 text-(length:--text-xs) leading-[1.3333] text-foreground">
                {text()}
              </Text>
            )}
          </If>
          <If when={unsaved().length > 0}>
            <IconButton
              testID="unsaved-count"
              name="circle-dot"
              label={unsaved().length === 1 ? "1 file with unsaved changes" : `${unsaved().length} files with unsaved changes`}
              pressed={showUnsaved()}
              tone="foreground"
              onPress={toggleUnsaved}
            />
          </If>
          <Each of={SIDEBAR_VIEWS.filter((view) => view.toolbar && view.available())}>
            {(view) => (
              <IconButton
                testID={view().toggleTestID}
                name={view().icon}
                label={view().title}
                shortcut={view().key}
                badge={view().id === "changes" ? activeChangeList().length || null : null}
                pressed={sidebarView() === view().id}
                onPress={() => toggleSidebarView(view().id)}
              />
            )}
          </Each>
          <View class="h-[18px] w-px bg-border" />
          <IconButton
            testID="toggle-focus"
            name="maximize-2"
            label="Focus mode"
            shortcutLabel={`${keymap.label("mod+k")} Z`}
            pressed={layout.focusMode()}
            onPress={() => layout.focusMode.update((on) => !on)}
          />
        </View>
      </If>
      <If when={layout.focusMode()}>
        {/* Keeps the text clear of the window's controls; no height where the system draws the title bar. */}
        <View testID="focus-title-bar" desktop={{ windowDrag: true }} style={{ height: titleBar().height }} />
      </If>
      <If when={layout.focusMode() && !toolbarRevealed()}>
        <View
          testID="focus-edge"
          class="absolute left-0 right-0 top-0 z-30 h-1.5"
          onMouseEnter={() => toolbarRevealed.set(true)}
        />
      </If>
      <If when={browsing()}>
        {(b) => (
          <BranchBanner
            branch={b().name}
            sha={b().sha}
            back={repository()?.overview?.branch ?? "the working tree"}
            base={branchBaseLabel()}
            movedBy={branchMovedBy()}
            onBack={leaveBranch}
            onCompare={() => openSidebarView("changes")}
            onCheckout={() => void performCheckout(b().name)}
            onRefresh={() => void refreshBranch()}
          />
        )}
      </If>
      <If when={showUnsaved() && unsaved().length > 0}>
        <UnsavedPanel root={props.path} files={unsaved()} onOpen={(file) => void open(file)} />
      </If>
      <View class={`flex-1 flex-row ${layout.focusMode() ? "justify-center" : ""}`}>
        <If when={!layout.focusMode() && layout.treeOpen()}>
          <View testID="tree-pane" class="relative z-10 flex-row border-r border-border bg-chrome" style={{ width: layout.treeWidth() }}>
            <View class="flex-1">
              <If when={browsing() && activeChangeList().length > 0}>
                <BranchChanges
                  base={branchBaseLabel()}
                  changes={activeChangeList()}
                  selected={diffPath()}
                  onOpen={(p) => void showDiff(p)}
                />
              </If>
              <Text
                testID="tree-title"
                style={{ textOverflow: "ellipsis-middle" }}
                class="line-clamp-1 px-4 pt-3 pb-1.5 text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground"
              >
                {path.basename(branchRoot())}
              </Text>
              <Each of={[`${branchRoot()}${NUL}${browsing()?.sha ?? "disk"}`]}>
                {() => (
                  <FileTree
                    root={branchRoot()}
                    onOpen={open}
                    annotated={annotated()}
                    unsaved={unsavedSet()}
                    conflict={conflictSet()}
                    changed={activeChanged()}
                    changedFolders={activeChangedFolders()}
                    current={openFile()}
                    reveal={revealFile()}
                    list={
                      browsing()
                        ? (dir) => branchFilesSignal()?.listing(dir) ?? Promise.resolve({ entries: [], truncated: false })
                        : undefined
                    }
                    watch={browsing() === null}
                    scope={props.windowId}
                    onListing={browsing() ? undefined : (dir, listing) => files.syncListing(dir, listing)}
                    onReady={() => treeReady.set(true)}
                    request={treeRequest()}
                    revision={treeRevision()}
                    onCreateFile={createNewFile}
                    onCreateFolder={createNewFolder}
                    onRename={applyRename}
                    onMove={applyRename}
                    onDuplicate={duplicateTree}
                    onDelete={(target) => removeTree(target)}
                    onUndo={undoFileOperation}
                    onCopyPath={copyTreePath}
                    onReveal={(target) => void revealTree(target)}
                  />
                )}
              </Each>
            </View>
            <ResizeHandle
              testID="tree-resize"
              side="tree"
              start={() => layout.treeWidth()}
              reset={TREE_DEFAULT}
              min={TREE_MIN}
              max={TREE_MAX}
              onWidth={(width) => layout.treeWidth.set(width)}
            />
          </View>
        </If>
        <View testID="center-pane" class={layout.focusMode() ? "flex-1 items-center" : "flex-1"}>
          <View
            class={`${layout.focusMode() ? "flex-1 w-full max-w-[1100px]" : "flex-1 bg-background"} ${
              activeThemeId() === "night" ? "shadow-lg" : ""
            }`}
          >
        <If
          when={diffPath()}
          else={
            <CodeView
              scope={props.windowId}
              session={activeSession()}
              root={branchRoot()}
              notes={notes}
              reveal={reveal()}
              goTo={goTo()}
              anchor={anchor()}
              onOpenFile={openLinked}
              onOpenTag={(tag) => {
                searchQuery.set(`#${tag}`);
                openSidebarView("search");
              }}
              onAnchorLine={anchorLine}
              filter={filter()}
              branch={browsing()?.name ?? null}
              commit={browsing()?.sha ?? null}
              short={browsing()?.short ?? null}
              onReveal={(file) => revealFile.update((r) => ({ file, n: (r?.n ?? 0) + 1 }))}
              change={openChange()}
              onShowChanges={() => {
                const file = openFile();
                if (file) void showDiff(relativePath(branchRoot(), file));
              }}
              onShowOutline={() => openSidebarView("outline")}
              onDefinition={goToDefinition}
              compare={compare}
              inline={sidebarView() === "changes"}
              onOpenMark={openMark}
              recent={recentFiles().filter((file) => /\.(md|markdown)$/i.test(file))}
              onTopLine={(file, line) => {
                // Until a link's heading is known, the old top line is not a visit.
                if (awaitingAnchor !== file) memory.scroll(file, line);
              }}
            />
          }
        >
          {(p) => (
            <If
              when={diffKey()}
              else={
                <View class="flex-1 items-center justify-center bg-background p-6">
                  <Text testID="diff-message" class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                    {uncompared() ?? `${p()} has no changes against the base now.`}
                  </Text>
                </View>
              }
            >
              {(key) => (
                <Each of={[key()]}>
                  {() => (
                    <DiffPane
                      scope={props.windowId}
                      folder={branchRoot()}
                      git={git}
                      change={diffChange()!}
                      base={browsing() && branchBaseSha() ? { kind: "commit", rev: branchBaseSha()! } : changes.base()}
                      newRev={browsing()?.sha}
                      newLabel={browsing()?.name}
                      headings={diffHeadings()}
                      notes={notes}
                      file={{ index: diffIndex(), count: activeChangeList().length }}
                      onOpenAt={(line) => openAt(p(), line)}
                      onFile={stepFile}
                      at={fromMark()?.oldStart ?? null}
                      unsaved={() => {
                        const session = fromMark()?.session;
                        return session?.unsaved() ? session.value() : null;
                      }}
                    />
                  )}
                </Each>
              )}
            </If>
          )}
        </If>
          </View>
        </View>
        <If when={!layout.focusMode() && sidebarView() !== null}>
          <View
            testID="sidebar-pane"
            class="relative z-10 flex-row border-l border-border"
            style={{ width: layout.sidebarWidth() }}
          >
            <Sidebar>
              <If when={sidebarView() === "changes"}>
                <ChangesPanel
                  changes={browsing() ? branchChanges : changes}
                  git={git}
                  current={diffPath()}
                  stats={(list) => changeStats(list)}
                  onOpen={(p) => void showDiff(p)}
                  onClose={closeSidebar}
                />
              </If>
              <If when={sidebarView() === "search"}>
                <SearchPanel
                  root={branchRoot()}
                  files={activeFiles()}
                  git={git}
                  source={branchSearch()}
                  fuzzy={layout.searchFuzzy}
                  initialQuery={searchQuery()}
                  onOpen={(file, line, selection) => showFile(file, { line, source: true, selection })}
                  onClose={() => {
                    closeSidebar();
                    searchQuery.set(null);
                  }}
                />
              </If>
              <If when={sidebarView() === "outline"}>
                <OutlinePanel
                  structure={openStructure(props.windowId)}
                  onGo={(file, line, column) => showFile(file, { line, column })}
                  onClose={closeSidebar}
                />
              </If>
              <If when={sidebarView() === "backlinks"}>
                <BacklinksPanel
                  code={codeLinks}
                  onReference={(relative, line, column) =>
                    showFile(absoluteIn(branchRoot(), relative), { line, column, source: true })
                  }
                  file={openFile()}
                  state={backlinks}
                  structure={openStructure(props.windowId)}
                  onGo={(file, line, column) => showFile(file, { line, column })}
                  onOpen={(file, line) => showFile(file, { line })}
                  onClose={closeSidebar}
                />
              </If>
              <If when={sidebarView() === "annotations"}>
                <AnnotationsPanel
                  notes={notes}
                  filter={filter()}
                  onFilter={(f) => filter.set(f)}
                  agent={agent}
                  showConnect={showConnect()}
                  onShowConnect={(open) => showConnect.set(open)}
                  onSelect={(a) => void select(a)}
                  onCopy={() => void copy()}
                  onClose={closeSidebar}
                />
              </If>
            </Sidebar>
            <ResizeHandle
              testID="sidebar-resize"
              side="sidebar"
              start={() => layout.sidebarWidth()}
              reset={SIDEBAR_DEFAULT}
              min={SIDEBAR_MIN}
              max={SIDEBAR_MAX}
              onWidth={(width) => layout.sidebarWidth.set(width)}
            />
          </View>
        </If>
      </View>
      <If when={switchOpen()}>
        <RecentSwitcher
          root={branchRoot()}
          files={recentFiles()}
          selected={switchIndex()}
          onChoose={(index) => chooseSwitch(index)}
        />
      </If>
      <If when={choosingLocation()}>
        <LocationPicker
          folder={repository()?.overview?.root ?? props.path}
          onClose={() => choosingLocation.set(false)}
          onWorktree={(worktree, newWindow) => void switchWorktree(worktree, newWindow)}
          onBranch={(branch, options) => chooseBranch(branch, options)}
          onCheckout={(branch) => void performCheckout(branch.name)}
        />
      </If>
      <If when={choosingFolder()}>
        <FolderPicker
          folder={props.path}
          onClose={() => choosingFolder.set(false)}
          onFolder={switchRecent}
          onOpenFolder={() => void commands.run("folder.open", props.windowId)}
        />
      </If>
      <If when={paletteRequest(props.windowId)}>
        {(request) => (
          <If
            when={!isStructureMode(request().mode)}
            else={
              <StructurePalette
                request={request()}
                windowId={props.windowId}
                folderIndex={() => untracked(shownIndex)}
                onGoInFile={(file, line, column) => showFile(file, { line, column })}
                onGoInFolder={(relative, line, column) =>
                  showFile(absoluteIn(branchRoot(), relative), { line, column, source: true })
                }
                onClose={closePalette}
              />
            }
          >
          <QuickOpen
            request={request()}
            root={branchRoot()}
            files={activeFiles()}
            recent={recentFiles()}
            changes={activeChangeList}
            openedAt={(file) => memory.openedAt(file)}
            windowId={props.windowId}
            onOpen={(file, line) => {
              closePalette();
              showFile(absoluteIn(branchRoot(), file), line === null ? {} : { line, source: true });
            }}
            onGoToLine={(line, column) => {
              const file = openFile();
              if (!file) return;
              showFile(file, { line, column: column ?? undefined, source: true, history: false });
            }}
            onClose={closePalette}
          />
          </If>
        )}
      </If>
    </View>
  );
}

function App() {
  cleanup(bindCommands(APP_COMMANDS, null));
  return (
    <View testID="app-root" class="flex-1 bg-window text-(length:--text-base)">
      <AppKeys scope="main" />
      <If when={openFolder()} else={<EmptyState onDrop={(paths) => void openFiles(paths, openHost)} />}>
        {(path) => (
          <Each of={[path()]}>
            {(folder) => (
              <FolderView
                path={folder()!}
                request={mainRequest}
                onRequest={(target) => mainRequest.set(target)}
                windowId="main"
                trail={mainTrail}
                titleState={readOnlyTitle}
              />
            )}
          </Each>
        )}
      </If>
      <If when={!openFolder()}>
        <If when={paletteRequest("main")}>{(request) => <QuickOpen windowId="main" request={request()} onClose={closePalette} />}</If>
      </If>
      <If when={zoomNotice()}>
        {(level) => (
          <View class="absolute left-0 right-0 top-2 items-center">
            <Text
              testID="zoom-notice"
              class="rounded-md border border-border bg-popover px-2 py-0.5 text-(length:--text-sm) leading-[1.4286] text-foreground shadow-sm"
            >
              {level()}
            </Text>
          </View>
        )}
      </If>
      <If when={openNotice()}>
        {(message) => (
          <View class="absolute left-0 right-0 top-10 items-center">
            <Text
              testID="open-notice"
              class="rounded-md border border-border bg-popover px-2 py-0.5 text-(length:--text-sm) leading-[1.4286] text-foreground shadow-sm"
            >
              {message()}
            </Text>
          </View>
        )}
      </If>
      <If when={settingsNotice() && !paletteRequest("main") && !settingsOpen()}>
        {(notice) => (
          <View class="absolute left-0 right-0 top-2 items-center">
            <Text
              testID="settings-invalid-notice"
              class="rounded-md border border-border bg-popover px-2 py-0.5 text-(length:--text-xs) leading-[1.3333] text-muted-foreground shadow-sm"
            >
              {notice()}
            </Text>
          </View>
        )}
      </If>
      <If when={keybindingsNotice() && !paletteRequest() && !settingsOpen()}>
        {(notice) => (
          <View class="absolute left-0 right-0 top-10 items-center">
            <Text
              testID="keybindings-invalid-notice"
              class="rounded-md border border-border bg-popover px-2 py-0.5 text-(length:--text-xs) leading-[1.3333] text-muted-foreground shadow-sm"
            >
              {notice()}
            </Text>
          </View>
        )}
      </If>
      <If when={settingsOpen()}>
        <Settings onOpenFile={openSettingsFile} />
      </If>
      <If when={licensesOpen()}>
        <Licenses />
      </If>
      <If when={aboutOpen()}>
        <About />
      </If>
    </View>
  );
}

void (async () => {
  await openLaunchFolder(openHost);
  await loadSettings();
  await loadKeybindings();
  void loadInstalledFonts();
})();
void loadZoom();
void loadSettingsPart();
// The whole UI follows the zoom level (its text tokens) and the chosen color theme.
// Both push into the runtime's own state: `untracked` marks the write as that step.
effect(() => {
  const scheme = appearance();
  untracked(() => setColorScheme(scheme));
});
effect(() => {
  const theme = themeFor(zoomLevel(), themeLightId(), themeDarkId(), fontSettings().uiSize);
  untracked(() => setTheme(theme));
});

// One thin, themed scroll bar look for every scroll view: the track clear, a
// small rounded thumb in the theme's border color, fading in and out only
// when motion is welcome. Views that can name their own bar pass the same
// theme, so a text diff's platform bar leaves them alone.
effect(() => {
  const theme = themedScrollbar();
  Scrollbar.setTheme(customVerticalScrollbarSuppressed() ? { ...theme, vertical: null } : theme);
});

// The Edit menu is the standard editing items and the commands' Edit and
// Selection categories, and the View menu is zoom; both follow the keys,
// including the user's changes.
if (isAvailable) {
  effect(() => {
    // The menu follows the window with the keyboard focus: its items run in
    // that window's scope, and their enabled state is that window's.
    const scope = focusedWindow()?.id ?? "main";
    const list = commands.unique(scope);
    const entries = keybindings();
    // The item's enabled state is read here, so the menu follows an editor
    // becoming editable or read-only and a selection changing.
    const item = (command: AppCommand) => {
      const key = effectiveKey(command, entries);
      // An editor command's key is the code view's, not a native menu
      // accelerator: while a field has the focus the menu must not take it.
      const shortcut = command.scope !== "editor" || editorHasFocus(scope) ? (key ?? undefined) : undefined;
      return {
        label: command.title,
        shortcut,
        // A field keeps its own editing keys: the menu is for the editor.
        when: "auto" as const,
        disabled: !(command.when?.() ?? true),
        // Through the registry, so a command picked here is remembered as recently run too.
        onSelect: () => void commands.run(command.id, scope),
      };
    };
    // The standard items an editor with the keyboard needs as its own.
    const reader = focusedReader(scope);
    const code = editorHasFocus(scope);
    const own = (id: string) => {
      if (reader && (id === "editor.selectAll" || (id === "editor.copy" && (reader.copies?.() ?? true)))) {
        const [label, shortcut, command] =
          id === "editor.copy" ? (["Copy", "mod+c", "copy"] as const) : (["Select All", "mod+a", "selectAll"] as const);
        return { label, shortcut, when: "auto" as const, disabled: false, onSelect: () => reader(command) };
      }
      const found = code ? list.find((command) => command.id === id) : undefined;
      return found && item(found);
    };
    const items = {
      edit: editMenu(list, item, own),
      view: ZOOM_COMMANDS.map((command) => ({
        label: command.title,
        shortcut: effectiveKey(command, entries) ?? undefined,
        onSelect: () => void commands.run(command.id, scope),
      })),
    };
    Menu.setApplicationMenu([
      {
        label: "Edit",
        submenu: items.edit,
      },
      { label: "View", submenu: items.view },
      {
        label: "Help",
        submenu: [
          { label: "Third-party licenses", onSelect: openLicenses },
          { label: "About Comonad", onSelect: openAbout },
        ],
      },
    ]);
  });
}

// Closing the window or quitting asks once about every file with unsaved changes.
const closeWindow = async () => {
  folderNavigation(openFolder() ?? "")?.save();
  if (await confirmUnsaved()) Window.get("main")?.close();
};
// Every quit request is answered at once, with a quit or a cancel: one left
// pending would swallow each later Quit too. A second request while the prompt
// is up shares its answer.
Application.on("quitRequest", async () => {
  try {
    for (const window of openWindows()) {
      const folder = window.folder();
      if (folder) folderNavigation(folder)?.save();
    }
  } catch (e) {
    // Where each folder was is not worth staying open for.
    console.warn("quit", e);
  }
  // A prompt still up decides, also once nothing is unsaved.
  const pending = pendingPrompt();
  let leave = !pending && untracked(unsavedCount) === 0;
  if (!leave) {
    // Answered before the prompt shows, since the prompt may never answer: the
    // request is cancelled, and the prompt's answer quits.
    Application.cancelQuitRequest();
    try {
      leave = await (pending ?? confirmUnsaved());
    } catch (e) {
      // Not asked or not saved: stay, so nothing is lost.
      console.warn("quit", e);
    }
  }
  if (leave) Application.quit();
});
// A window holds a folder, and with none the app can do nothing: closing the
// last one quits, on macOS too.
if (isAvailable) Application.setQuitMode("lastWindowClosed");
// Where each folder was is written before the process ends.
Application.on("quit", () => navigationSaved());

// Files the system opens the app with, a later launch's path:line:column, and
// the `comonad://` links the command-line tool opens. One window per folder;
// the app's `openHost` decides which one.
if (isAvailable) {
  Application.on("openFiles", ({ paths }) => openFiles(paths, openHost));
  Application.on("secondInstance", (launch) => openLaunch(launch, openHost));
  Application.on("reopen", () => Window.get("main")?.focus());
}
UrlScheme.on("open", ({ url }) => openLink(url, openHost));

// A conflict that appears while the app is not in front is told with a
// system notification, once per file while it lasts.
const notifyConflict = conflictNotifier(
  () => untracked(lifecycle) === "active",
  (file, gone) => {
    Notifications.show(conflictNotification(file, path.basename(file), gone)).catch((e) =>
      console.warn("notification", e),
    );
  },
);
effect(() => {
  const u = unsavedFiles().find((x) => x.conflict);
  notifyConflict(u ? { file: u.file, gone: u.gone } : null);
});

/** The window's title: how many files are unsaved, before the app's. */
function title(): string {
  const count = unsavedFiles().length;
  const readOnly = readOnlyTitle();
  if (readOnly) return `${readOnly} — Comonad`;
  return count > 0 ? `● ${count} unsaved — Comonad` : "Comonad";
}

/** A window's size when it first opens, in points: room for the tree, the file and the sidebar. */
const WINDOW_SIZE = { width: 1200, height: 800 };

// The diagram engine sits behind the app: it draws the Markdown files'
// diagrams, once one is shown.
mount(() => (
  <View class="flex-1">
    <Window id="main" title={title()} titleBar={TITLE_BAR} closeOnPress={false}
      defaultSize={WINDOW_SIZE} restoreBounds
      onClosePress={() => void closeWindow()}
      onOpenChange={(event) => {
        if (!event.open) abandonPrompt("main");
      }}
    >
      <View class="flex-1 text-(length:--text-base)">
        <DiagramEngineView />
        <App />
      </View>
    </Window>
    <Each of={extraWindows()}>
      {(window) => (
        <Window
          id={window().id}
          title={window().readOnlyTitle() ?? "Comonad"}
          titleBar={TITLE_BAR}
          defaultSize={WINDOW_SIZE}
          closeOnPress={false}
          onClosePress={() => {
            void (async () => {
              folderNavigation(window().folder() ?? "")?.save();
              if (await confirmUnsaved()) Window.get(window().id)?.close();
            })();
          }}
          onOpenChange={(event) => {
            if (event.open) return;
            abandonPrompt(window().id);
            closeExtraWindow(window().id);
          }}
        >
          <View class="flex-1 text-(length:--text-base)">
            <DiagramEngineView />
            <AppKeys scope={window().id} />
            <Each of={[window().folder()]}>
              {(folder) => (
                <FolderView
                  path={folder()!}
                  request={window().request}
                  onRequest={(target) => window().request.set(target)}
                  windowId={window().id}
                  trail={window().trail}
                  titleState={window().readOnlyTitle}
                  switchFolder={async (next) => {
                    window().folder.set(next);
                    return true;
                  }}
                />
              )}
            </Each>
          </View>
        </Window>
      )}
    </Each>
  </View>
));
