import { batch, cleanup, computed, effect, keymap, lifecycle, mount, Notifications, signal, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { Application, Window } from "nsh/desktop";
import path from "path";
import { AnnotationsPanel } from "./Annotate";
import { ChangesPanel } from "./ChangesPanel";
import { type Change, changesByPath } from "./changes";
import { folderAnnotations } from "./annotations/folder";
import { type Annotation, type Filter, shownBy } from "./annotations/model";
import { absoluteIn } from "./annotations/paths";
import { defaultStoreDir } from "./annotations/store";
import { agentConfig } from "./connect";
import { CodeView, type GoTo, relativePath, type Reveal } from "./CodeView";
import { DiffPane } from "./DiffPane";
import { FileTree } from "./FileTree";
import type { AnchorRequest } from "./MarkdownView";
import { COPY_KEY, copyForAgent, copyNotice } from "./copy";
import { confirmUnsaved, unsavedFile } from "./edit";
import { conflictNotification, conflictNotifier, STATE_CLASS } from "./fileState";
import { chooseFolder, dataDir, openFolder, openLaunchFolder } from "./folder";
import { folderChanges } from "./folderChanges";
import { gitIn } from "./git";

// Text colors are set on every Text: a Text without one can be drawn dark on a
// dark background (nsh 0.9.0).

function EmptyState() {
  return (
    <View class="flex-1 items-center justify-center gap-4 bg-background">
      <Text class="text-lg text-muted-foreground">No folder open</Text>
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

/** Above the tree, the file with unsaved changes, in conflict with the disk or not: a press opens it. */
function PendingFile(props: { root: string; file: string; conflict: boolean; onOpen: () => void }) {
  const state = () => (props.conflict ? "conflict" : "unsaved");
  return (
    <View testID="pending-files" class="border-b border-border py-1">
      <Button
        testID={`pending:${relativePath(props.root, props.file)}`}
        accessibilityLabel={`${props.conflict ? "Conflict" : "Unsaved"}: ${relativePath(props.root, props.file)}`}
        onPress={props.onOpen}
        class="mx-1 flex-row items-center gap-1.5 rounded-sm px-2 py-0.5 hover:bg-accent"
      >
        <Text class={`text-xs font-medium ${STATE_CLASS[state()]}`}>{props.conflict ? "Conflict" : "Unsaved"}</Text>
        <Text class="line-clamp-1 flex-1 text-xs text-foreground">{relativePath(props.root, props.file)}</Text>
      </Button>
    </View>
  );
}

function FolderView(props: { path: string }) {
  // One file is open at a time; there are no tabs.
  const openFile = signal<string | null>(null);
  // The store is polled: what an agent changes over MCP shows without a restart.
  // A --data-dir that cannot be used: no store at all, and the panel says why.
  const data = dataDir();
  const notes = folderAnnotations(
    props.path,
    "unusable" in data ? { dir: null, error: data.unusable } : { dir: defaultStoreDir(data.dir) },
  );
  cleanup(() => notes.dispose());
  const agent = "unusable" in data ? data.unusable : agentConfig(props.path, data.given ? data.dir : null);
  // Which annotations the panel, the code view and the tree show.
  const filter = signal<Filter>("all");
  const reveal = signal<Reveal | null>(null);
  // A heading a link in a Markdown file asked for, in the file it opened.
  const anchor = signal<(AnchorRequest & { file: string }) | null>(null);
  const goTo = signal<GoTo | null>(null);
  // The panel appears on demand.
  // Open from the start when there is no store to use, so that it is not missed.
  const showPanel = signal("unusable" in data);
  keymap.bind("mod+shift+a", () => showPanel.update((v) => !v));

  // What git says changed, followed while the folder is open: the tree marks it, the panel lists it.
  const git = gitIn(props.path);
  const changes = folderChanges(git);
  const changeList = computed(() => {
    const r = changes.result();
    return r?.state === "ok" ? r.changes : [];
  });
  const changed = computed(() => changesByPath(props.path, changeList()));
  const showChanges = signal(false);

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
  keymap.bind("mod+shift+g", () => showChanges.update((v) => !v));

  // The files with annotations the filter shows.
  const annotated = computed(
    () => new Set(notes.all().filter((a) => shownBy(filter(), a)).map((a) => absoluteIn(props.path, a.path))),
  );
  // Neither sent nor handled.
  const pending = computed(() => notes.all().filter((a) => a.status === "pending").length);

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
  // "always": the read-only editor has the focus while reading, and counts as editing otherwise.
  keymap.bind(COPY_KEY, () => void copy(), { when: "always" });

  /** Whether `file` may be opened: the open file's unsaved changes, if any, were saved or discarded. */
  const mayOpen = (file: string): Promise<boolean> =>
    file === openFile() ? Promise.resolve(true) : confirmUnsaved();

  /** Opens `file` (a press in the tree); says whether it did. */
  const open = async (file: string): Promise<boolean> => {
    if (!(await mayOpen(file))) return false;
    batch(() => {
      diffPath.set(null);
      goTo.set(null);
      openFile.set(file);
      anchor.set(null);
    });
    return true;
  };

  /** Opens `file` from a link in a Markdown file, then goes to its heading `heading`. */
  const openLinked = async (file: string, heading: string | null) => {
    if (!(await mayOpen(file))) return;
    batch(() => {
      diffPath.set(null);
      goTo.set(null);
      openFile.set(file);
      anchor.update((a) => (heading ? { file, anchor: heading, n: (a?.n ?? 0) + 1 } : null));
    });
  };

  /** Shows the diff of a changed file (a press in the Changes panel); the code view's unsaved edits are settled first. */
  const showDiff = async (p: string) => {
    if (diffPath() === null && !(await confirmUnsaved())) return;
    diffPath.set(p);
  };
  const stepFile = (step: 1 | -1) => {
    const next = changeList()[diffIndex() + step];
    if (next) diffPath.set(next.path);
  };
  /** Opens the diff's file in the code view at `line`. */
  const openAt = (p: string, line: number) => {
    batch(() => {
      diffPath.set(null);
      anchor.set(null);
      openFile.set(path.join(props.path, ...p.split("/")));
      goTo.update((g) => ({ line, n: (g?.n ?? 0) + 1 }));
    });
  };

  const select = async (a: Annotation) => {
    const file = absoluteIn(props.path, a.path);
    if (!(await mayOpen(file))) return;
    batch(() => {
      diffPath.set(null);
      goTo.set(null);
      openFile.set(file);
      anchor.set(null);
      reveal.update((r) => ({ id: a.id, n: (r?.n ?? 0) + 1 }));
    });
  };

  return (
    <View class="flex-1 bg-background">
      <View class="flex-row items-center gap-3 border-b border-border px-3 py-2">
        <View class="flex-1" selectable>
          <Text testID="folder-path" class="text-sm text-foreground">
            {props.path}
          </Text>
        </View>
        <If when={notice()}>
          {(text) => (
            <Text testID="copy-notice" class="rounded-sm bg-muted px-2 py-0.5 text-xs text-foreground">
              {text()}
            </Text>
          )}
        </If>
        <Button
          testID="toggle-changes"
          accessibilityLabel="Changes"
          onPress={() => showChanges.update((v) => !v)}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showChanges() ? "bg-accent" : ""}`}
        >
          <Text class="text-xs text-foreground">
            {changeList().length > 0 ? `Changes · ${changeList().length}` : "Changes"}
          </Text>
        </Button>
        <Button
          testID="toggle-annotations"
          accessibilityLabel="Annotations"
          onPress={() => showPanel.update((v) => !v)}
          class={`rounded-sm px-2 py-0.5 hover:bg-accent ${showPanel() ? "bg-accent" : ""}`}
        >
          <Text class="text-xs text-foreground">
            {pending() > 0 ? `Annotations · ${pending()}` : "Annotations"}
          </Text>
        </Button>
      </View>
      <View class="flex-1 flex-row">
        <View class="w-64 border-r border-border">
          <If when={unsavedFile()}>
            {(u) => <PendingFile root={props.path} file={u().file} conflict={u().conflict} onOpen={() => void open(u().file)} />}
          </If>
          <FileTree
            root={props.path}
            onOpen={open}
            annotated={annotated()}
            unsaved={unsavedFile()?.file ?? null}
            conflict={unsavedFile()?.conflict ? unsavedFile()!.file : null}
            changed={changed()}
            current={openFile()}
          />
        </View>
        <If
          when={diffPath()}
          else={
            <CodeView
              file={openFile()}
              root={props.path}
              notes={notes}
              reveal={reveal()}
              goTo={goTo()}
              anchor={anchor()}
              onOpenFile={openLinked}
              filter={filter()}
            />
          }
        >
          {(p) => (
            <If
              when={diffKey()}
              else={
                <View class="flex-1 items-center justify-center bg-background p-6">
                  <Text testID="diff-message" class="text-sm text-muted-foreground">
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
        <If when={showPanel()}>
          <View class="w-72 border-l border-border">
            <AnnotationsPanel
              notes={notes}
              filter={filter()}
              onFilter={(f) => filter.set(f)}
              agent={agent}
              onSelect={(a) => void select(a)}
              onCopy={() => void copy()}
            />
          </View>
        </If>
      </View>
    </View>
  );
}

function App() {
  return (
    <View class="flex-1 bg-background">
      <If when={openFolder()} else={<EmptyState />}>
        {(path) => <FolderView path={path()} />}
      </If>
    </View>
  );
}

void openLaunchFolder();

// Closing the window or quitting asks first about unsaved changes.
const closeWindow = async () => {
  if (await confirmUnsaved()) Window.get("main")?.close();
};
Application.on("quitRequest", async () => {
  if (await confirmUnsaved()) Application.quit();
  else Application.cancelQuitRequest();
});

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
  const u = unsavedFile();
  notifyConflict(u?.conflict ? { file: u.file, gone: u.gone } : null);
});

/** The window's title: the unsaved file's name, marked, before the app's. */
function title(): string {
  const unsaved = unsavedFile();
  return unsaved ? `● ${path.basename(unsaved.file)} — Comonad` : "Comonad";
}

mount(() => (
  <Window id="main" title={title()} closeOnPress={false} onClosePress={() => void closeWindow()}>
    <App />
  </Window>
));
