import { batch, Clipboard, cleanup, computed, effect, keymap, lifecycle, mount, Notifications, setColorScheme, setTheme, signal, Text, untracked, UrlScheme, View } from "nsh";
import { Button } from "nsh/base";
import { Application, isAvailable, Menu, Window } from "nsh/desktop";
import path from "path";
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
  settingsNotice,
  settingsOpen,
  toggleLightDark,
} from "./app/settings";
import { loadInstalledFonts } from "./app/fonts";
import { themeFor } from "./app/theme";
import { AnnotationsPanel } from "./annotations/Annotate";
import { ChangesPanel } from "./diff/ChangesPanel";
import { type Change, changesByPath } from "./diff/changes";
import { folderAnnotations } from "./annotations/folder";
import { type Annotation, type Filter, shownBy } from "./annotations/model";
import { absoluteIn } from "./annotations/paths";
import { agentConfig } from "./annotations/connect";
import { CodeView, type GoTo, relativePath, type Reveal } from "./code/CodeView";
import { DiagramEngineView } from "./markdown/Diagram";
import { BacklinksPanel } from "./notes/BacklinksPanel";
import { backlinksFor } from "./notes/backlinks";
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
  ZOOM_COMMANDS,
  ZOOM_IN_SHIFT_KEY,
} from "./app/commands";
import { closePalette, openPalette, paletteRequest } from "./app/palette";
import { FileTree } from "./files/FileTree";
import { QuickOpen } from "./search/QuickOpen";
import { SearchPanel, type SearchSelection } from "./search/SearchPanel";
import type { AnchorRequest } from "./markdown/MarkdownView";
import { COPY_KEY, copyForAgent, copyNotice } from "./annotations/copy";
import { confirmUnsaved, unsavedAt, unsavedFiles } from "./files/edit";
import { conflictNotification, conflictNotifier, STATE_CLASS } from "./files/fileState";
import { chooseFolder, openFolder, openLaunchFolder, setOpenFolder, storeDir } from "./app/folder";
import { folderChanges } from "./diff/folderChanges";
import { gitIn } from "./diff/git";
import { fileIndex } from "./search/fileIndex";
import { FolderMemory, folderNavigation } from "./app/recent";
import { fileSessions, type FileSession } from "./files/session";
import { loadZoom, zoomLevel, zoomNotice } from "./app/zoom";
import { type OpenTarget } from "./open/target";
import { openFiles, openLaunch, openLink, type OpenHost, type OpenWindow } from "./open/windows";
import { installCli } from "./open/cli";

// A file the system, a link or the command line asked the main window to
// show; the folder's view takes it, opens the file at its line, and clears it.
const mainRequest = signal<OpenTarget | null>(null);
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
  folder: string;
  request: ReturnType<typeof signal<OpenTarget | null>>;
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
    extraWindows.update((list) => [...list, { id, folder: target.folder, request }]);
  },
  notice: showOpenNotice,
};

/** Closes an extra window: its folder view goes with it. */
function closeExtraWindow(id: string): void {
  extraWindows.update((list) => list.filter((w) => w.id !== id));
}

/** The settings.json to start from when the file does not exist yet. */
function defaultSettingsText(): string {
  const d = DEFAULT_SETTINGS;
  return JSON.stringify(
    { version: 1, theme: d.theme, appearance: d.appearance, highlighter: d.highlighter, fonts: d.fonts },
    null,
    2,
  ) + "\n";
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
    mainRequest.set({ folder, file, line: 0, column: 0, seed: defaultSettingsText() });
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
      showOpenNotice(
        result.kind === "installed"
          ? `Installed comonad in ${path.dirname(result.file)}`
          : result.kind === "declined"
            ? "Command-line tool not changed."
            : result.message,
      );
    },
  },
  {
    id: "palette.commands",
    title: "Show All Commands",
    category: "View",
    key: PALETTE_KEY,
    keyOptions: { when: "always", overFocused: true },
    remember: false,
    run: () => openPalette("commands"),
  },
  {
    id: "quick-open",
    title: "Quick Open",
    category: "Go",
    key: QUICK_OPEN_KEY,
    keyOptions: { when: "always" },
    when: () => openFolder() !== null,
    run: () => openPalette("files"),
  },
  {
    id: "theme.color",
    title: "Color theme",
    category: "View",
    run: () => openPalette("themes"),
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
];

function EmptyState() {
  return (
    <View class="flex-1 items-center justify-center gap-4 bg-background">
      <Text class="text-(length:--text-lg) leading-[1.5556] text-muted-foreground">No folder open</Text>
      <Button
        testID="open-folder"
        onPress={() => void chooseFolder()}
        class="rounded-(--radius) bg-primary px-4 py-2 active:bg-primary/90"
      >
        <Text class="text-primary-foreground">Open Folder</Text>
      </Button>
    </View>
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
              <Text class={`text-(length:--text-xs) leading-[1.3333] font-medium ${STATE_CLASS[entry().conflict ? "conflict" : "unsaved"]}`}>
                {entry().conflict ? "!" : "●"}
              </Text>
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
                <Text class={`w-3 text-(length:--text-xs) leading-[1.3333] ${note()?.conflict ? STATE_CLASS.conflict : STATE_CLASS.unsaved}`}>
                  {note() ? (note()!.conflict ? "!" : "●") : ""}
                </Text>
                <Text class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{path.basename(rel())}</Text>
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

function FolderView(props: {
  path: string;
  /** A file to show, from the system, a link or the command line; cleared once shown. */
  request: () => OpenTarget | null | undefined;
  onRequest: (target: OpenTarget | null) => void;
  /** The window it renders in, for bringing it to the front. */
  windowId: string;
}) {
  // One file is shown at a time; there are no tabs. The sessions keep each
  // file's state while the folder is open.
  const sessions = fileSessions();
  // Recent files and the back/forward history, remembered across launches.
  const memory =
    folderNavigation(props.path) ??
    new FolderMemory(props.path, null, { recent: [], history: [], index: 0 });
  cleanup(() => {
    sessions.dispose();
    memory.dispose();
  });
  const openFile = signal<string | null>(null);
  // The open note's backlinks and unlinked mentions, kept in step with the vault.
  const backlinks = backlinksFor(() => openFile(), () => props.path);
  const showBacklinks = signal(false);
  const activeSession = computed((): FileSession | null => {
    const file = openFile();
    return file ? sessions.get(file) : null;
  });
  // The store is polled: what an agent changes over MCP shows without a restart.
  const notes = folderAnnotations(props.path, { dir: storeDir() });
  cleanup(() => notes.dispose());
  const agent = agentConfig(props.path);
  // Which annotations the panel, the code view and the tree show.
  const filter = signal<Filter>("all");
  const reveal = signal<Reveal | null>(null);
  // A heading a link in a Markdown file asked for, in the file it opened.
  const anchor = signal<(AnchorRequest & { file: string }) | null>(null);
  const goTo = signal<GoTo | null>(null);
  // The panel appears on demand; "Connect an agent" can open it with its instructions shown.
  const showPanel = signal(false);
  const showConnect = signal(false);
  // A file opened from Quick Open or a link can be shown in the tree.
  const revealFile = signal<{ file: string; n: number } | null>(null);

  // What git says changed, followed while the folder is open: the tree marks it, the panel lists it.
  const git = gitIn(props.path);
  const changes = folderChanges(git);
  const changeList = computed(() => {
    const r = changes.result();
    return r?.state === "ok" ? r.changes : [];
  });
  const changed = computed(() => changesByPath(props.path, changeList()));
  const showChanges = signal(false);
  const showSearch = signal(false);
  // What Search in Files starts with (a #tag pressed in a note), or null.
  const searchQuery = signal<string | null>(null);
  // Quick Open reads its file list on first use, and the tree keeps it current.
  const files = fileIndex(props.path, git);

  // The changed file whose diff is shown in place of the code view, by its path in the folder.
  const diffPath = signal<string | null>(null);
  const diffIndex = computed(() => changeList().findIndex((c) => c.path === diffPath()));
  // Shown while it is in the list; a file no longer changed shows a note.
  const diffChange = computed((): Change | null => changeList()[diffIndex()] ?? null);
  // A view of its own for each file, kind of change and base.
  const diffKey = computed(() => {
    const c = diffChange();
    return c ? JSON.stringify([c.path, c.kind, c.from ?? null, changes.base()]) : null;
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
  const showUnsaved = signal(false);
  let lastUnsaved = 0;
  effect(() => {
    const n = unsaved().length;
    if (n > lastUnsaved) showUnsaved.set(true);
    if (n === 0) showUnsaved.set(false);
    lastUnsaved = n;
  });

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
    if (file) void Clipboard.writeText(relativePath(props.path, file));
  };
  const copyAbsolute = () => {
    const file = openFile();
    if (file) void Clipboard.writeText(file);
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
    const session = sessions.open(file);
    if (options.seed !== undefined) {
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
  };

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
    diffPath.set(p);
  };
  const stepFile = (step: 1 | -1) => {
    const next = changeList()[diffIndex() + step];
    if (next) diffPath.set(next.path);
  };
  /** Opens the diff's file in the code view at `line`. */
  const openAt = (p: string, line: number) => {
    showFile(path.join(props.path, ...p.split("/")), { line, source: true });
  };

  const select = async (a: Annotation) => {
    const file = absoluteIn(props.path, a.path);
    showFile(file, { line: a.range.start.line, source: true });
    reveal.update((r) => ({ id: a.id, n: (r?.n ?? 0) + 1 }));
  };

  /** Goes back or forward in the history, to a file and line. */
  const stepHistory = (delta: 1 | -1) => {
    const location = memory.step(delta);
    if (!location) return;
    showFile(location.file, { line: location.line, history: false });
  };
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

  cleanup(
    bindCommands([
      {
        id: "annotations.copy",
        title: "Copy Annotations for Agent",
        category: "Annotations",
        key: COPY_KEY,
        keyOptions: { when: "always" },
        run: () => void copy(),
      },
      {
        id: "annotations.show",
        title: "Show Annotations Panel",
        category: "Annotations",
        key: "mod+shift+a",
        keyOptions: { when: "always" },
        run: () => showPanel.update((v) => !v),
      },
      {
        id: "annotations.connect",
        title: "Connect an Agent",
        category: "Annotations",
        run: () => batch(() => {
          showPanel.set(true);
          showConnect.set(true);
        }),
      },
      {
        id: "backlinks.show",
        title: "Show Backlinks",
        category: "Backlinks",
        key: "mod+shift+b",
        keyOptions: { when: "always" },
        when: () => openFile() !== null,
        run: () => showBacklinks.update((v) => !v),
      },
      {
        id: "changes.show",
        title: "Show Changes",
        category: "Changes",
        key: "mod+shift+g",
        keyOptions: { when: "always" },
        run: () => showChanges.update((v) => !v),
      },
      {
        id: "search.files",
        title: "Search in Files",
        category: "Search",
        key: "mod+shift+f",
        keyOptions: { when: "always" },
        run: () => showSearch.set(true),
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
    ]),
  );

  return (
    <View
      class="flex-1 bg-background"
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
      <View class="flex-row items-center gap-3 border-b border-border px-3 py-2">
        <View class="flex-1" selectable>
          <Text testID="folder-path" class="text-(length:--text-sm) leading-[1.4286] text-foreground">
            <Text testID="folder-path-foreground">{props.path}</Text>
          </Text>
        </View>
        <If when={notice()}>
          {(text) => (
            <Text testID="copy-notice" class="rounded-sm bg-muted px-2 py-0.5 text-(length:--text-xs) leading-[1.3333] text-foreground">
              {text()}
            </Text>
          )}
        </If>
        <If when={unsaved().length > 0}>
          <Button
            testID="unsaved-count"
            accessibilityLabel={`${unsaved().length} files with unsaved changes`}
            onPress={() => showUnsaved.update((v) => !v)}
            class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showUnsaved() ? "bg-accent" : ""}`}
          >
            <Text testID="unsaved-count-text" class="text-(length:--text-xs) leading-[1.3333] text-foreground">
              {`${unsaved().length} unsaved`}
            </Text>
          </Button>
        </If>
        <Button
          testID="toggle-changes"
          accessibilityLabel="Changes"
          onPress={() => showChanges.update((v) => !v)}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showChanges() ? "bg-accent" : ""}`}
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
            {changeList().length > 0 ? `Changes · ${changeList().length}` : "Changes"}
          </Text>
        </Button>
        <Button
          testID="toggle-annotations"
          accessibilityLabel="Annotations"
          onPress={() => showPanel.update((v) => !v)}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showPanel() ? "bg-accent" : ""}`}
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
            {pending() > 0 ? `Annotations · ${pending()}` : "Annotations"}
          </Text>
        </Button>
        <Button
          testID="toggle-backlinks"
          accessibilityLabel="Backlinks"
          onPress={() => showBacklinks.update((v) => !v)}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showBacklinks() ? "bg-accent" : ""}`}
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
            {backlinks.count() > 0 ? `Backlinks · ${backlinks.count()}` : "Backlinks"}
          </Text>
        </Button>
      </View>
      <If when={showUnsaved() && unsaved().length > 0}>
        <UnsavedPanel root={props.path} files={unsaved()} onOpen={(file) => void open(file)} />
      </If>
      <View class="flex-1 flex-row">
        <View class="w-64 border-r border-border">
          <FileTree
            root={props.path}
            onOpen={open}
            annotated={annotated()}
            unsaved={unsavedSet()}
            conflict={conflictSet()}
            changed={changed()}
            current={openFile()}
            reveal={revealFile()}
            onListing={(dir, listing) => files.syncListing(dir, listing)}
          />
        </View>
        <If
          when={diffPath()}
          else={
            <CodeView
              session={activeSession()}
              root={props.path}
              notes={notes}
              reveal={reveal()}
              goTo={goTo()}
              anchor={anchor()}
              onOpenFile={openLinked}
              onOpenTag={(tag) => {
                searchQuery.set(`#${tag}`);
                showSearch.set(true);
              }}
              onAnchorLine={anchorLine}
              filter={filter()}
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
                    {`${p()} has no changes against the base now.`}
                  </Text>
                </View>
              }
            >
              {(key) => (
                <Each of={[key()]}>
                  {() => (
                    <DiffPane
                      folder={props.path}
                      git={git}
                      change={diffChange()!}
                      base={changes.base()}
                      notes={notes}
                      file={{ index: diffIndex(), count: changeList().length }}
                      onOpenAt={(line) => openAt(p(), line)}
                      onFile={stepFile}
                    />
                  )}
                </Each>
              )}
            </If>
          )}
        </If>
        <If when={showChanges()}>
          <View class="w-72 border-l border-border">
            <ChangesPanel
              changes={changes}
              git={git}
              current={diffPath()}
              onOpen={(p) => void showDiff(p)}
            />
          </View>
        </If>
        <If when={showSearch()}>
          <View class="w-72 border-l border-border">
            <SearchPanel
              root={props.path}
              files={files}
              git={git}
              initialQuery={searchQuery()}
              onOpen={(file, line, selection) => showFile(file, { line, source: true, selection })}
              onClose={() => {
                showSearch.set(false);
                searchQuery.set(null);
              }}
            />
          </View>
        </If>
        <If when={showBacklinks()}>
          <View class="w-72 border-l border-border">
            <BacklinksPanel
              file={openFile()}
              state={backlinks}
              onOpen={(file, line) => showFile(file, { line, source: true })}
            />
          </View>
        </If>
        <If when={showPanel()}>
          <View class="w-72 border-l border-border">
            <AnnotationsPanel
              notes={notes}
              filter={filter()}
              onFilter={(f) => filter.set(f)}
              agent={agent}
              showConnect={showConnect()}
              onShowConnect={(open) => showConnect.set(open)}
              onSelect={(a) => void select(a)}
              onCopy={() => void copy()}
            />
          </View>
        </If>
      </View>
      <If when={switchOpen()}>
        <RecentSwitcher
          root={props.path}
          files={recentFiles()}
          selected={switchIndex()}
          onChoose={(index) => chooseSwitch(index)}
        />
      </If>
      <If when={paletteRequest()}>
        {(request) => (
          <QuickOpen
            request={request()}
            root={props.path}
            files={files}
            recent={recentFiles()}
            onOpen={(file, line) => {
              closePalette();
              showFile(absoluteIn(props.path, file), line === null ? {} : { line, source: true });
            }}
            onClose={closePalette}
          />
        )}
      </If>
    </View>
  );
}

function App() {
  cleanup(bindCommands(APP_COMMANDS));
  // The palette's former key stays an alias, and Command++ is Command+Shift+=.
  cleanup(
    keymap.bind(
      {
        [PALETTE_ALIAS_KEY]: () => openPalette("commands"),
        [ZOOM_IN_SHIFT_KEY]: () => void commands.run("zoom-in"),
      },
      { when: "always", overFocused: true },
    ),
  );
  return (
    <View testID="app-root" class="flex-1 bg-background text-(length:--text-base)">
      <If when={openFolder()} else={<EmptyState />}>
        {(path) => (
          <FolderView
            path={path()}
            request={mainRequest}
            onRequest={(target) => mainRequest.set(target)}
            windowId="main"
          />
        )}
      </If>
      <If when={!openFolder()}>
        <If when={paletteRequest()}>{(request) => <QuickOpen request={request()} onClose={closePalette} />}</If>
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
      <If when={settingsNotice() && !paletteRequest() && !settingsOpen()}>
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
  void loadInstalledFonts();
})();
void loadZoom();
void loadSettingsPart();
// The whole UI follows the zoom level (its text tokens) and the chosen color theme.
effect(() => setColorScheme(appearance()));
effect(() => setTheme(themeFor(zoomLevel(), activeThemeId(), fontSettings().uiSize)));

// The View menu: the same commands as the keys and the palette.
if (isAvailable) {
  Menu.setApplicationMenu([
    {
      label: "View",
      submenu: ZOOM_COMMANDS.map((command) => ({
        label: command.title,
        shortcut: command.key ?? undefined,
        // Through the registry, so a command picked here is remembered as recently run too.
        onSelect: () => void commands.run(command.id),
      })),
    },
    {
      label: "Help",
      submenu: [
        { label: "Third-party licenses", onSelect: openLicenses },
        { label: "About Comonad", onSelect: openAbout },
      ],
    },
  ]);
}

// Closing the window or quitting asks once about every file with unsaved changes.
const closeWindow = async () => {
  folderNavigation(openFolder() ?? "")?.save();
  if (await confirmUnsaved()) Window.get("main")?.close();
};
Application.on("quitRequest", async () => {
  for (const window of openWindows()) {
    const folder = window.folder();
    if (folder) folderNavigation(folder)?.save();
  }
  if (await confirmUnsaved()) Application.quit();
  else Application.cancelQuitRequest();
});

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
  return count > 0 ? `● ${count} unsaved — Comonad` : "Comonad";
}

// The diagram engine sits behind the app: it draws the Markdown files'
// diagrams, once one is shown.
mount(() => (
  <View class="flex-1">
    <Window id="main" title={title()} closeOnPress={false} onClosePress={() => void closeWindow()}>
      <View class="flex-1 text-(length:--text-base)">
        <DiagramEngineView />
        <App />
      </View>
    </Window>
    <Each of={extraWindows()}>
      {(window) => (
        <Window
          id={window().id}
          title="Comonad"
          closeOnPress={false}
          onClosePress={() => {
            void (async () => {
              if (await confirmUnsaved()) Window.get(window().id)?.close();
            })();
          }}
          onOpenChange={(event) => {
            if (!event.open) closeExtraWindow(window().id);
          }}
        >
          <View class="flex-1 text-(length:--text-base)">
            <DiagramEngineView />
            <FolderView
              path={window().folder}
              request={window().request}
              onRequest={(target) => window().request.set(target)}
              windowId={window().id}
            />
          </View>
        </Window>
      )}
    </Each>
  </View>
));
