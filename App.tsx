import { batch, cleanup, computed, keymap, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import path from "path";
import { AnnotationsPanel } from "./Annotate";
import { ChangesPanel } from "./ChangesPanel";
import { changesByPath } from "./changes";
import { folderAnnotations } from "./annotations/folder";
import type { Annotation } from "./annotations/model";
import { absoluteIn } from "./annotations/paths";
import { CodeView, type Reveal } from "./CodeView";
import { FileTree } from "./FileTree";
import type { AnchorRequest } from "./MarkdownView";
import { COPY_KEY, copyForAgent, copyNotice } from "./copy";
import { chooseFolder, openFolder, openLaunchFolder } from "./folder";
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

function FolderView(props: { path: string }) {
  // One file is open at a time; there are no tabs.
  const openFile = signal<string | null>(null);
  const notes = folderAnnotations(props.path);
  const reveal = signal<Reveal | null>(null);
  // A heading a link in a Markdown file asked for, in the file it opened.
  const anchor = signal<(AnchorRequest & { file: string }) | null>(null);
  const open = (file: string) => {
    batch(() => {
      openFile.set(file);
      anchor.set(null);
    });
  };
  const openLinked = (file: string, heading: string | null) => {
    batch(() => {
      openFile.set(file);
      anchor.update((a) => (heading ? { file, anchor: heading, n: (a?.n ?? 0) + 1 } : null));
    });
  };
  // The panel appears on demand.
  const showPanel = signal(false);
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
  keymap.bind("mod+shift+g", () => showChanges.update((v) => !v));

  // Resolved annotations are no longer shown in the files.
  const annotated = computed(
    () => new Set(notes.all().filter((a) => a.status !== "resolved").map((a) => absoluteIn(props.path, a.path))),
  );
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

  const select = (a: Annotation) => {
    batch(() => {
      open(absoluteIn(props.path, a.path));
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
          <FileTree
            root={props.path}
            onOpen={open}
            annotated={annotated()}
            changed={changed()}
            current={openFile()}
          />
        </View>
        <CodeView
          file={openFile()}
          root={props.path}
          notes={notes}
          reveal={reveal()}
          anchor={anchor()}
          onOpenFile={openLinked}
        />
        <If when={showChanges()}>
          <View class="w-72 border-l border-border">
            <ChangesPanel
              changes={changes}
              git={git}
              onOpen={(p) => open(path.join(props.path, ...p.split("/")))}
            />
          </View>
        </If>
        <If when={showPanel()}>
          <View class="w-72 border-l border-border">
            <AnnotationsPanel notes={notes} onSelect={select} onCopy={() => void copy()} />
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

mount(() => (
  <Window id="main" title="Comonad">
    <App />
  </Window>
));
