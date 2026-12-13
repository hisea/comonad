// The Settings page (cmd+,): a list of parts on the left and the chosen
// part's rows on the right, as operad-desktop, VS Code and Zed show them.
// Every setting is one row with its name, a line of description, its default
// when it differs and a control of its kind; each change is written to
// settings.json at once, and the file is followed so a hand edit reloads the
// page. "Open settings.json" closes the page and shows the file in the main
// code view as an ordinary file. Escape or Close puts the folder view back as
// it was, touching no file.

import { appInfo, computed, effect, type JSX, keymap, platform, reduceMotion, Scroll, signal, Storage, Text, View } from "nsh";
import { Button, Input, Switch } from "nsh/base";
import { titleBar } from "nsh/desktop";
import { Themes } from "comonad-native";
import path from "path";
import { installCli, type InstallResult } from "../open/cli";
import { FontField } from "./FontPicker";
import { held, type ReadingWidth } from "./fontModel";
import {
  activeThemeId,
  appearance,
  autoClose,
  autoIndent,
  stickyHeader,
  setStickyHeader,
  baseKeymap,
  fileIconTheme,
  fontSettings,
  highlighter,
  setAppearance,
  setAutoClose,
  setVimClipboard,
  vimClipboard,
  setAutoIndent,
  setBaseKeymap,
  setCodeFont,
  setDarkThemeId,
  setFileIconTheme,
  setHighlighter,
  setLightThemeId,
  setConfirmDelete,
  setReadingFont,
  setUiFontSize,
  settings,
  settingsFile,
  settingsNotice,
  settingsOpen,
  themeDarkId,
  themeLightId,
  type Appearance,
  type BaseKeymap,
  type FileIconTheme,
  type Highlighter,
} from "./settings";
import {
  APPEARANCE_OPTIONS,
  FILE_ICON_OPTIONS,
  HIGHLIGHTER_OPTIONS,
  KEYMAP_OPTIONS,
  NUMBER_LIMITS,
  RECENT_FILES_VALUE,
  READING_WIDTH_OPTIONS,
  rowMatches,
  SETTINGS_PARTS,
  SETTING_ROWS,
  type SettingRow,
  type SettingsPart,
} from "./settingsSchema";
import { themes } from "./theme";
import { installThemeFromFile, openThemesFolder, themeIssues, themeNotice } from "./themeStore";
import { openLicenses } from "./LicensesView";
import { Icon, iconSize } from "./Icon";
import { KeybindingsSettings } from "../keybindings/KeybindingsView";
import { resetZoom, zoomIn, zoomLabel, zoomLevel, zoomOut } from "./zoom";
import { themedScrollbar } from "./scrollbars";

/** The part open last; remembered across launches. */
const part = signal<SettingsPart>("general");
const PART_KEY = "settingsPart";

/** Whether the user chose a part, so a late storage read does not undo it. */
let partPicked = false;

function isPart(value: unknown): value is SettingsPart {
  return SETTINGS_PARTS.some((entry) => entry.id === value);
}

/** Reads the part the last opening showed, if any. */
export async function loadSettingsPart(): Promise<void> {
  try {
    const saved = await Storage.getItem(PART_KEY);
    if (!partPicked && isPart(saved)) part.set(saved);
  } catch (e) {
    console.warn("settings part", e);
  }
}

/** Opens a part and remembers it. */
export function chooseSettingsPart(next: SettingsPart): void {
  partPicked = true;
  part.set(next);
  void Storage.setItem(PART_KEY, next).catch((e) => console.warn("settings part", e));
}

function stepPart(step: 1 | -1): void {
  const at = SETTINGS_PARTS.findIndex((entry) => entry.id === part());
  const next = SETTINGS_PARTS[(at + step + SETTINGS_PARTS.length) % SETTINGS_PARTS.length];
  if (next) chooseSettingsPart(next.id);
}

function partTitle(id: SettingsPart): string {
  return SETTINGS_PARTS.find((entry) => entry.id === id)?.title ?? id;
}

/** A quiet notice about an action on the page. */
const pageNotice = signal<string | null>(null);

/** Closes the page and opens settings.json as an ordinary file in the window. */
function openSettingsFile(onOpenFile: (file: string) => void): void {
  const file = settingsFile();
  if (file === null) {
    pageNotice.set("No settings file in this build.");
    return;
  }
  closeSettings();
  onOpenFile(file);
}

/** A number with a text field and step buttons; a typed value is held to its limits. */
function NumberField(props: {
  testID: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const draft = signal(String(props.value));
  let focused = false;
  effect(() => {
    const next = String(props.value);
    if (!focused) draft.set(next);
  });
  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim().length === 0 || !Number.isFinite(n)) return;
    props.onChange(held(n, props.value, props.min, props.max));
  };
  const hold = () => {
    focused = false;
    const n = held(Number(draft()), props.value, props.min, props.max);
    draft.set(String(n));
    props.onChange(n);
  };
  return (
    <View class="flex-row items-center gap-1">
      <Input
        testID={props.testID}
        accessibilityLabel={props.label}
        class="w-14 rounded-sm border border-input px-2 py-1 text-center text-(length:--text-sm) leading-[1.4286] text-foreground"
        value={draft()}
        selectTextOnFocus
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(e) => {
          draft.set(e.value);
          commit(e.value);
        }}
        onFocus={() => {
          focused = true;
        }}
        onBlur={hold}
        onSubmit={hold}
      />
      <Button
        testID={`${props.testID}:down`}
        accessibilityLabel={`${props.label} down`}
        onPress={() => props.onChange(held(props.value - 1, props.value, props.min, props.max))}
        class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">−</Text>
      </Button>
      <Button
        testID={`${props.testID}:up`}
        accessibilityLabel={`${props.label} up`}
        onPress={() => props.onChange(held(props.value + 1, props.value, props.min, props.max))}
        class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">+</Text>
      </Button>
    </View>
  );
}

/** One of a few choices, each a button that says whether it is chosen. */
function ChoiceField<T extends string>(props: {
  testID: string;
  label: string;
  options: readonly { id: T; label: string; detail?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View class="flex-row flex-wrap justify-end gap-1.5">
      <Each of={props.options}>
        {(option) => (
          <Button
            testID={`${props.testID}:${option().id}`}
            accessibilityLabel={option().label}
            accessibilityState={{ selected: props.value === option().id }}
            onPress={() => props.onChange(option().id)}
            class={`min-w-20 items-start gap-0.5 rounded-sm border px-2 py-1 text-left hover:bg-accent ${
              props.value === option().id ? "border-primary bg-accent" : "border-border"
            }`}
          >
            <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{option().label}</Text>
            <If when={option().detail}>
              {(detail) => (
                <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{detail()}</Text>
              )}
            </If>
          </Button>
        )}
      </Each>
    </View>
  );
}

/** On or off, as a switch. */
function SwitchField(props: { testID: string; label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Switch
      testID={props.testID}
      accessibilityLabel={props.label}
      checked={props.value}
      onChange={(e) => props.onChange(e.checked)}
      trackClass={`h-5 w-9 rounded-full border p-0.5 ${props.value ? "border-primary-fill bg-primary-fill" : "border-border bg-muted"}`}
      thumbClass={`h-4 w-4 rounded-full ${props.value ? "bg-primary-fill-foreground" : "bg-background"} ${reduceMotion() ? "" : "transition-transform"} checked:translate-x-4`}
    />
  );
}

/** The color themes, each with its light and dark background, and the files. */
function ThemeField(props: { for: "light" | "dark" }) {
  const chosen = () => (props.for === "light" ? themeLightId() : themeDarkId());
  const choose = (id: string) => (props.for === "light" ? setLightThemeId(id) : setDarkThemeId(id));
  return (
    <View class="w-[340px] gap-1.5">
      <Each of={themes()}>
        {(theme) => (
          <Button
            testID={`settings-theme-${props.for}:${theme().id}`}
            accessibilityLabel={theme().name}
            accessibilityState={{ selected: chosen() === theme().id }}
            onPress={() => choose(theme().id)}
            class={`flex-row items-center gap-2 rounded-sm border px-2 py-1.5 text-left hover:bg-accent ${
              chosen() === theme().id ? "border-primary bg-accent" : "border-border"
            }`}
          >
            <View class="h-5 w-9 items-center justify-center rounded-sm border border-border" style={{ backgroundColor: theme().light.background }}>
              <Text class="text-(length:--text-xs) leading-[1.3333]" style={{ color: theme().light.foreground }}>Aa</Text>
            </View>
            <View class="h-5 w-9 items-center justify-center rounded-sm border border-border" style={{ backgroundColor: theme().dark.background }}>
              <Text class="text-(length:--text-xs) leading-[1.3333]" style={{ color: theme().dark.foreground }}>Aa</Text>
            </View>
            <Text class="flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground">{theme().name}</Text>
            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
              {chosen() === theme().id ? "current" : ""}
            </Text>
          </Button>
        )}
      </Each>
      <If when={props.for === "light"}>
        <View class="flex-row gap-1.5">
          <Button
            testID={`settings-theme-install-${props.for}`}
            accessibilityLabel="Install theme from file"
            onPress={() => void installThemeFromFile()}
            class="flex-1 rounded-sm border border-border px-2 py-1 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Install theme from file…</Text>
          </Button>
          <Button
            testID={`settings-theme-folder-${props.for}`}
            accessibilityLabel="Open themes folder"
            onPress={() => void openThemesFolder()}
            class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Open themes folder</Text>
          </Button>
        </View>
      </If>
      <If when={themeNotice()}>
        {(text) => (
          <Text testID="settings-theme-notice" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {text()}
          </Text>
        )}
      </If>
      <Each of={themeIssues()}>
        {(issue) => (
          <Text
            testID={`settings-theme-error:${issue().file}`}
            class="text-(length:--text-xs) leading-[1.3333] text-red-700 dark:text-red-300"
          >
            {`${issue().file}: ${issue().reason}`}
          </Text>
        )}
      </Each>
    </View>
  );
}

/** The zoom level, with steps and a reset. */
function ZoomField() {
  return (
    <View class="flex-row items-center gap-1">
      <Button
        testID="settings-zoom-out"
        accessibilityLabel="Zoom out"
        onPress={zoomOut}
        class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">−</Text>
      </Button>
      <Text testID="settings-zoom-value" class="w-12 text-center text-(length:--text-sm) leading-[1.4286] text-foreground">
        {zoomLabel(zoomLevel())}
      </Text>
      <Button
        testID="settings-zoom-in"
        accessibilityLabel="Zoom in"
        onPress={zoomIn}
        class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">+</Text>
      </Button>
      <Button
        testID="settings-zoom-reset"
        accessibilityLabel="Reset zoom"
        onPress={resetZoom}
        class="rounded-sm border border-border px-2 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset</Text>
      </Button>
    </View>
  );
}

/** A row that writes its setting at once, with its default and reset. */
function Row(props: { row: SettingRow; onOpenFile: (file: string) => void }) {
  const row = props.row;
  const changed = () => row.changed?.() ?? false;
  return (
    <View
      testID={`settings-row:${row.key}`}
      class="flex-row items-start gap-4 rounded-sm border border-border px-3 py-2"
    >
      <View class="flex-1 gap-0.5">
        <View class="flex-row items-center gap-2">
          <Text testID={`settings-name:${row.key}`} class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">
            {row.title}
          </Text>
          <If when={changed()}>
            <Text
              testID={`settings-modified:${row.key}`}
              class="rounded-sm bg-accent px-1.5 py-0.5 text-(length:--text-xs) leading-[1.3333] text-foreground"
            >
              Modified
            </Text>
          </If>
        </View>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{row.description}</Text>
        <If when={changed()}>
          <Text testID={`settings-default:${row.key}`} class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {`Default: ${row.defaultText?.() ?? ""}`}
          </Text>
        </If>
      </View>
      <View class="items-end gap-1.5">{control(row, props.onOpenFile)}</View>
      <If when={changed() && row.reset !== undefined}>
        <Button
          testID={`settings-reset:${row.key}`}
          accessibilityLabel={`Reset ${row.title} to default`}
          onPress={() => row.reset?.()}
          class="self-center rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reset to default</Text>
        </Button>
      </If>
    </View>
  );
}

function numberValue(key: string): number {
  const fonts = fontSettings();
  switch (key) {
    case "fonts.code.size":
      return fonts.code.size;
    case "fonts.code.lineHeight":
      return fonts.code.lineHeight;
    case "fonts.reading.size":
      return fonts.reading.size;
    case "fonts.reading.lineHeight":
      return fonts.reading.lineHeight;
    case "fonts.uiSize":
      return fonts.uiSize;
    default:
      return 0;
  }
}

function setNumber(key: string, value: number): void {
  switch (key) {
    case "fonts.code.size":
      setCodeFont({ size: value });
      break;
    case "fonts.code.lineHeight":
      setCodeFont({ lineHeight: value });
      break;
    case "fonts.reading.size":
      setReadingFont({ size: value });
      break;
    case "fonts.reading.lineHeight":
      setReadingFont({ lineHeight: value });
      break;
    case "fonts.uiSize":
      setUiFontSize(value);
      break;
  }
}

/** Installs the command-line tool and says how it went. */
async function installCommandLineTool(): Promise<void> {
  try {
    const result: InstallResult = await installCli();
    pageNotice.set(
      result.kind === "installed"
        ? `Installed comonad in ${path.dirname(result.file)}`
        : result.kind === "declined"
          ? "Command-line tool not changed."
          : result.message,
    );
  } catch (e) {
    pageNotice.set(String((e as Error).message ?? e));
  }
}

/** Shows the settings file's folder in the system's file browser. */
async function revealSettingsFile(): Promise<void> {
  const file = settingsFile();
  if (file === null) {
    pageNotice.set("No settings file to reveal.");
    return;
  }
  try {
    Themes.openFolder(path.dirname(file));
  } catch (e) {
    pageNotice.set(`Could not reveal the settings file: ${String((e as Error).message ?? e)}`);
  }
}

/** The test ids of the numeric rows, which the tests and the page share. */
const NUMBER_TEST_IDS: Record<string, string> = {
  "fonts.code.size": "settings-code-size",
  "fonts.code.lineHeight": "settings-code-line-height",
  "fonts.reading.size": "settings-reading-size",
  "fonts.reading.lineHeight": "settings-reading-line-height",
  "fonts.uiSize": "settings-ui-size",
};

/** The control of one row, by what the row holds. */
function control(row: SettingRow, onOpenFile: (file: string) => void): JSX.Element {
  switch (row.key) {
    case "appearance":
      return (
        <ChoiceField
          testID="settings-appearance"
          label="Appearance"
          options={APPEARANCE_OPTIONS}
          value={appearance()}
          onChange={(value) => setAppearance(value as Appearance)}
        />
      );
    case "themeLight":
      return <ThemeField for="light" />;
    case "themeDark":
      return <ThemeField for="dark" />;
    case "fileIcons":
      return (
        <ChoiceField
          testID="settings-file-icons"
          label="File icons"
          options={FILE_ICON_OPTIONS}
          value={fileIconTheme()}
          onChange={(value) => setFileIconTheme(value as FileIconTheme)}
        />
      );
    case "highlighter":
      return (
        <ChoiceField
          testID="settings-highlighter"
          label="Highlighter"
          options={HIGHLIGHTER_OPTIONS}
          value={highlighter()}
          onChange={(value) => setHighlighter(value as Highlighter)}
        />
      );
    case "autoIndent":
      return (
        <SwitchField
          testID="settings-auto-indent"
          label="Auto-indent"
          value={autoIndent()}
          onChange={(on) => setAutoIndent(on)}
        />
      );
    case "stickyHeader":
      return (
        <SwitchField
          testID="settings-sticky-header"
          label="Sticky header"
          value={stickyHeader()}
          onChange={(on) => setStickyHeader(on)}
        />
      );
    case "autoClose":
      return (
        <SwitchField
          testID="settings-auto-close"
          label="Auto-close brackets and quotes"
          value={autoClose()}
          onChange={(on) => setAutoClose(on)}
        />
      );
    case "keymap":
      return (
        <ChoiceField
          testID="settings-keymap"
          label="Base keymap"
          options={KEYMAP_OPTIONS}
          value={baseKeymap()}
          onChange={(value) => setBaseKeymap(value as BaseKeymap)}
        />
      );
    case "vimClipboard":
      return (
        <SwitchField
          testID="settings-vim-clipboard"
          label="Vim uses the system clipboard"
          value={vimClipboard()}
          onChange={(on) => setVimClipboard(on)}
        />
      );
    case "keybindings.list":
      return <KeybindingsSettings onOpenFile={onOpenFile} />;
    case "fonts.code.family":
      return (
        <FontField
          testID="settings-code-font"
          label="Code font"
          value={fontSettings().code.family}
          monoFirst
          fallbackText="using the platform's monospaced font."
          onChange={(family) => setCodeFont({ family })}
        />
      );
    case "fonts.reading.family":
      return (
        <FontField
          testID="settings-reading-font"
          label="Reading font"
          value={fontSettings().reading.family}
          monoFirst={false}
          fallbackText="using the system font."
          onChange={(family) => setReadingFont({ family })}
        />
      );
    case "fonts.code.ligatures":
      return (
        <SwitchField
          testID="settings-code-ligatures"
          label="Ligatures"
          value={fontSettings().code.ligatures}
          onChange={(ligatures) => setCodeFont({ ligatures })}
        />
      );
    case "fonts.reading.width":
      return (
        <View class="flex-row gap-1">
          <Each of={READING_WIDTH_OPTIONS}>
            {(width) => (
              <Button
                testID={`settings-reading-width:${width().id}`}
                accessibilityLabel={`${width().label} reading width`}
                accessibilityState={{ selected: fontSettings().reading.width === width().id }}
                onPress={() => setReadingFont({ width: width().id as ReadingWidth })}
                class={`rounded-sm border px-2 py-0.5 hover:bg-accent ${
                  fontSettings().reading.width === width().id ? "border-primary bg-accent" : "border-border"
                }`}
              >
                <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{width().label}</Text>
              </Button>
            )}
          </Each>
        </View>
      );
    case "ui.zoom":
      return <ZoomField />;
    case "general.recent":
      return (
        <Text testID="settings-recent-value" class="text-(length:--text-sm) leading-[1.4286] text-foreground">
          {RECENT_FILES_VALUE}
        </Text>
      );
    case "confirmDelete":
      return (
        <SwitchField
          testID="settings-confirm-delete"
          label="Confirm before deleting"
          value={settings().confirmDelete}
          onChange={setConfirmDelete}
        />
      );
    case "general.cli":
      return (
        <Button
          testID="settings-install-cli"
          accessibilityLabel="Install command-line tool"
          onPress={() => void installCommandLineTool()}
          class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Install command-line tool</Text>
        </Button>
      );
    case "general.defaultApp":
      return (
        <Text class="max-w-[340px] text-right text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {platform.os === "macos"
            ? "In Finder, right-click a file, choose Open With > Comonad, then Change All."
            : "Choose Comonad in your system's settings for the file types it opens."}
        </Text>
      );
    case "about.info":
      return (
        <View class="items-end gap-0.5">
          <Text testID="settings-app-name" class="text-(length:--text-sm) leading-[1.4286] text-foreground">
            {appInfo().name ?? "Comonad"}
          </Text>
          <Text testID="settings-app-version" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {appInfo().version ? `Version ${appInfo().version}` : "Development build"}
          </Text>
          <Text testID="settings-app-build" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {appInfo().build === null ? "" : `Build ${appInfo().build}`}
          </Text>
        </View>
      );
    case "about.file":
      return (
        <View class="max-w-[420px] items-end gap-1">
          <Text testID="settings-file-path" class="text-right text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {settingsFile() ?? "No settings file in this build."}
          </Text>
          <Button
            testID="settings-reveal-file"
            accessibilityLabel="Reveal settings file"
            onPress={() => void revealSettingsFile()}
            class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
          >
            <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Reveal settings file</Text>
          </Button>
        </View>
      );
    case "about.licenses":
      return (
        <Button
          testID="settings-licenses"
          accessibilityLabel="Third-party licenses"
          onPress={openLicenses}
          class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Third-party licenses</Text>
        </Button>
      );
    default: {
      const limits = NUMBER_LIMITS[row.key];
      if (limits) {
        return (
          <NumberField
            testID={NUMBER_TEST_IDS[row.key]}
            label={row.title}
            value={numberValue(row.key)}
            min={limits.min}
            max={limits.max}
            onChange={(value) => setNumber(row.key, value)}
          />
        );
      }
      return <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">—</Text>;
    }
  }
}

/** A part row's content height, and its icon box: 20 points around a 16-point icon. */
function partBox(): number {
  return Math.round(iconSize() * 1.25);
}

/** The Settings page, mounted while it is open. */
export function Settings(props: { onOpenFile: (file: string) => void }) {
  keymap.bind("escape", closeSettings, { when: "always", overFocused: true });
  keymap.bind(
    {
      down: () => stepPart(1),
      up: () => stepPart(-1),
      home: () => chooseSettingsPart(SETTINGS_PARTS[0].id),
      end: () => chooseSettingsPart(SETTINGS_PARTS[SETTINGS_PARTS.length - 1].id),
    },
    { when: "notEditing", repeat: true },
  );
  const query = signal("");
  const modifiedOnly = signal(false);
  const searching = computed(() => query().trim().length > 0 || modifiedOnly());
  const filtered = computed(() =>
    SETTING_ROWS.filter(
      (row) =>
        (!modifiedOnly() || (row.changed?.() ?? false)) &&
        rowMatches(row, query()),
    ),
  );
  const groups = computed(() => {
    if (!searching()) {
      return [{ part: part(), rows: filtered().filter((row) => row.part === part()) }].filter(
        (group) => group.rows.length > 0,
      );
    }
    return SETTINGS_PARTS.map((entry) => ({
      part: entry.id,
      rows: filtered().filter((row) => row.part === entry.id),
    })).filter((group) => group.rows.length > 0);
  });
  return (
    <View testID="settings-view" class="absolute inset-0 bg-background">
      {/* The window's title bar too, as the toolbar is: it drags the window and clears its controls. */}
      <View
        testID="settings-header"
        desktop={{ windowDrag: true }}
        style={{ paddingLeft: titleBar().left ? titleBar().left + 6 : 14 }}
        class="h-10 flex-none flex-row items-center gap-2 border-b border-border bg-chrome pr-3.5"
      >
        <Text testID="settings-title" class="text-(length:--text-sm) leading-[1.4286] font-semibold text-foreground">Settings</Text>
        <View class="flex-1" />
        <Input
          testID="settings-search"
          accessibilityLabel="Search settings"
          class="w-64 rounded-sm border border-input px-2 py-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
          value={query()}
          placeholder="Search settings"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => query.set(e.value)}
        />
        <Button
          testID="settings-modified-filter"
          accessibilityLabel="Modified settings"
          accessibilityState={{ selected: modifiedOnly() }}
          onPress={() => modifiedOnly.update((on) => !on)}
          class={`rounded-sm border px-2 py-1 hover:bg-accent ${
            modifiedOnly() ? "border-primary bg-accent" : "border-border"
          }`}
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Modified</Text>
        </Button>
        <Button
          testID="settings-open-file"
          accessibilityLabel="Open settings.json"
          onPress={() => openSettingsFile(props.onOpenFile)}
          class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Open settings.json</Text>
        </Button>
        <Button
          testID="settings-close"
          accessibilityLabel="Close Settings"
          onPress={closeSettings}
          class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Close</Text>
        </Button>
      </View>
      <If when={settingsNotice()}>
        {(notice) => (
          <Text testID="settings-notice" class="border-b border-border px-4 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {notice()}
          </Text>
        )}
      </If>
      <If when={pageNotice()}>
        {(notice) => (
          <Text testID="settings-page-notice" class="border-b border-border px-4 py-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
            {notice()}
          </Text>
        )}
      </If>
      <View class="flex-1 flex-row">
        <View testID="settings-parts" class="w-56 gap-0.5 border-r border-border p-2">
          <Each of={SETTINGS_PARTS}>
            {(entry) => (
              <Button
                testID={`settings-part:${entry().id}`}
                accessibilityLabel={entry().title}
                accessibilityState={{ selected: part() === entry().id }}
                onPress={() => chooseSettingsPart(entry().id)}
                class={`w-full flex-row items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-accent ${
                  part() === entry().id ? "bg-accent text-foreground" : ""
                }`}
              >
                {/* The icon box and the title share one whole-point height, so every row snaps alike. */}
                <View
                  testID={`settings-part-icon:${entry().id}`}
                  class="flex-none items-center justify-center"
                  style={{ width: partBox(), height: partBox() }}
                >
                  <Icon name={entry().icon} />
                </View>
                <Text
                  style={{ numberOfLines: 1, height: partBox() }}
                  class="min-w-0 flex-1 text-(length:--text-sm) leading-[1.4286] text-foreground"
                >
                  {entry().title}
                </Text>
              </Button>
            )}
          </Each>
        </View>
        <Scroll scrollbar={themedScrollbar()} class="flex-1">
          <View class="gap-3 p-4">
            <Each of={groups()}>
              {(group) => (
                <View class="gap-1.5">
                  <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">
                    {partTitle(group().part)}
                  </Text>
                  <Each of={group().rows}>
                    {(row) => <Row row={row()} onOpenFile={props.onOpenFile} />}
                  </Each>
                </View>
              )}
            </Each>
            <If when={filtered().length === 0}>
              <Text testID="settings-no-results" class="p-4 text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                No settings match.
              </Text>
            </If>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

/** Opens the Settings page, optionally at a part. */
export function openSettings(on?: SettingsPart): void {
  if (on) chooseSettingsPart(on);
  settingsOpen.set(true);
}

/** Closes the Settings page. It never touches a file. */
export function closeSettings(): void {
  settingsOpen.set(false);
  pageNotice.set(null);
}

/** Opens the Settings page, or closes it when it is open. */
export function toggleSettings(): void {
  if (settingsOpen()) closeSettings();
  else openSettings();
}
