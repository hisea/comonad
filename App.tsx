import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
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
  return (
    <View class="flex-1 bg-background">
      <View class="flex-row items-center border-b border-border px-3 py-2" selectable>
        <Text testID="folder-path" class="text-sm text-foreground">
          {props.path}
        </Text>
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
