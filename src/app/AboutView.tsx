// The About view: the app's name and version, and the way to the
// third-party notices. It is reached from Settings and from the palette.

import { keymap, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { appInfo } from "nsh";
import { titleBar } from "nsh/desktop";
import { AppIcon } from "./BrandMark";
import { openLicenses } from "./LicensesView";
import { themedScrollbar } from "./scrollbars";

/** Whether the About view is open. */
export const aboutOpen = signal(false);

/** Opens the About view. */
export function openAbout(): void {
  aboutOpen.set(true);
}

/** Closes the About view. */
export function closeAbout(): void {
  aboutOpen.set(false);
}

/** The About view, mounted while it is open. */
export function About() {
  keymap.bind("escape", closeAbout, { when: "always", overFocused: true });
  const info = appInfo();
  const version = info.version ? `Version ${info.version}` : "Development build";
  return (
    // Padded by the title bar's height, so the card stays below the window's controls.
    <View testID="about-view" style={{ paddingTop: titleBar().height }} class="absolute inset-0 items-center justify-center bg-black/20">
      {/* No taller than the room there is: what does not fit scrolls, never reaching the title bar. */}
      <View testID="about-card" class="max-h-full w-[420px] rounded-md border border-border bg-background p-4 shadow-lg">
        <Scroll scrollbar={themedScrollbar()} class="min-h-0 shrink">
          <View class="gap-3">
            <View class="flex-row items-center gap-3">
              <AppIcon size={40} />
              <View class="flex-1">
                <Text class="text-(length:--text-lg) leading-[1.5556] font-semibold text-foreground">About Comonad</Text>
                <Text testID="about-version" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">{version}</Text>
              </View>
              <Button testID="about-close" accessibilityLabel="Close About" onPress={closeAbout} class="rounded-sm px-2 py-0.5 hover:bg-accent">
                <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">Close</Text>
              </Button>
            </View>
            <Text class="text-(length:--text-sm) leading-[1.4286] text-foreground">A reading-first code browser for the age of AI coding agents.</Text>
            <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
              Code highlighting uses giallo, unmodified, under EUPL-1.2.
            </Text>
            <View class="flex-row justify-end gap-2">
              <Button
                testID="about-licenses"
                accessibilityLabel="Third-party licenses"
                onPress={() => {
                  closeAbout();
                  openLicenses();
                }}
                class="rounded-sm border border-border px-2 py-1 hover:bg-accent"
              >
                <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Third-party licenses</Text>
              </Button>
            </View>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
