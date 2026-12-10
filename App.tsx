import { batch, computed, keymap, mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import { AnnotationsPanel } from "./Annotate";
import { folderAnnotations } from "./annotations/folder";
import type { Annotation } from "./annotations/model";
import { absoluteIn } from "./annotations/paths";
import { CodeView, type Reveal } from "./CodeView";
import { FileTree } from "./FileTree";
import { chooseFolder, openFolder, openLaunchFolder } from "./folder";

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
  // The panel appears on demand.
  const showPanel = signal(false);
  keymap.bind("mod+shift+a", () => showPanel.update((v) => !v));

  const annotated = computed(() => new Set(notes.all().map((a) => absoluteIn(props.path, a.path))));
  const pending = computed(() => notes.all().filter((a) => a.status === "pending").length);

  const select = (a: Annotation) => {
    batch(() => {
      openFile.set(absoluteIn(props.path, a.path));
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
            onOpen={(file) => openFile.set(file)}
            annotated={annotated()}
            current={openFile()}
          />
        </View>
        <CodeView file={openFile()} root={props.path} notes={notes} reveal={reveal()} />
        <If when={showPanel()}>
          <View class="w-72 border-l border-border">
            <AnnotationsPanel notes={notes} onSelect={select} />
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
