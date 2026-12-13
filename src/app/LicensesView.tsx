// The third-party licenses page: every crate, grammar and theme the app
// ships, with its license text. `licenses.json` is generated from the Rust
// dependencies and the vendored assets by `cargo run --bin licenses`; the
// notices check in `nsh test` fails when a new dependency has no entry.

import { keymap, Scroll, signal, Text, View } from "nsh";
import { themedScrollbar } from "./scrollbars";
import { Button } from "nsh/base";
import { titleBar } from "nsh/desktop";
import data from "./licenses.json";

/** One component's entry in the generated notices. */
export interface LicenseComponent {
  name: string;
  version: string;
  kind: "crate" | "theme" | "grammar" | "asset";
  license: string;
  source: string;
  texts: number[];
}

/** One distinct license text. */
export interface LicenseText {
  title: string;
  text: string;
}

const notices = data as { components: LicenseComponent[]; texts: LicenseText[] };

/** Whether the licenses page is open. */
export const licensesOpen = signal(false);

/** Opens the third-party licenses page. */
export function openLicenses(): void {
  licensesOpen.set(true);
}

/** Closes the licenses page. */
export function closeLicenses(): void {
  licensesOpen.set(false);
}

const KIND_TITLES: Record<LicenseComponent["kind"], string> = {
  crate: "Crates",
  grammar: "Grammars and themes",
  theme: "Themes",
  asset: "Assets",
};

/** The third-party licenses page, mounted while it is open. */
export function Licenses() {
  keymap.bind("escape", closeLicenses, { when: "always", overFocused: true });
  return (
    // Padded by the title bar's height, so the card stays below the window's controls.
    <View testID="licenses-view" style={{ paddingTop: titleBar().height }} class="absolute inset-0 items-center justify-center bg-black/20">
      <View testID="licenses-card" class="max-h-full w-[880px] gap-3 rounded-md border border-border bg-background p-4 shadow-lg">
        <View class="flex-row items-center">
          <Text class="flex-1 text-(length:--text-lg) leading-[1.5556] font-semibold text-foreground">Third-party licenses</Text>
          <Button
            testID="licenses-close"
            accessibilityLabel="Close Third-party licenses"
            onPress={closeLicenses}
            class="rounded-sm px-2 py-0.5 hover:bg-accent"
          >
            <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Close</Text>
          </Button>
        </View>
        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          giallo 0.6.0 is used unmodified under EUPL-1.2. Source: https://github.com/kermanx/giallo
        </Text>
        <Scroll scrollbar={themedScrollbar()} class="max-h-[560px] min-h-0 shrink">
          <View class="gap-3">
            <Each of={(["crate", "grammar", "theme", "asset"] as const)}>
              {(kind) => (
                <View class="gap-1">
                  <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">{KIND_TITLES[kind()]}</Text>
                  <Each of={notices.components.filter((component) => component.kind === kind())}>
                    {(component) => (
                      <View testID={`license:${component().name}:${component().version}`} class="flex-row items-baseline gap-2">
                        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">
                          {`${component().name} ${component().version}`}
                        </Text>
                        <Text class="flex-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{component().license}</Text>
                        <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{component().source}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
            <View class="gap-2">
              <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-muted-foreground">License texts</Text>
              <Each of={notices.texts}>
                {(license, i) => (
                  <View testID={`license-text:${i()}`} class="gap-1 rounded-sm border border-border p-2">
                    <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-foreground">{license().title}</Text>
                    <Text class="font-mono text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{license().text}</Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
