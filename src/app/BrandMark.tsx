// Comonad's Margin Mark: three pill strokes (margin bar + two passage lines)
// for the empty state and UI chrome, and the Light/Dark app icon squircle for
// About and packaging.

import { colorScheme, Image, View } from "nsh";
import iconDarkUrl from "./brand/app-icon-dark.png?url";
import iconLightUrl from "./brand/app-icon-light.png?url";

/**
 * The three-stroke Margin Mark, scaled to `size` points. Uses the active
 * theme's primary, foreground and muted colors so it follows Paper, Night,
 * Instrument and imported themes live.
 */
export function BrandMark(props: { size?: number; testID?: string; class?: string }) {
  const s = () => props.size ?? 34;
  const barW = () => Math.max(3, Math.round(s() * 0.11));
  const barH = () => Math.round(s() * 0.66);
  const gap = () => Math.max(4, Math.round(s() * 0.13));
  const lineH = () => barW();
  const topW = () => Math.round(s() * 0.56);
  const botW = () => Math.round(s() * 0.41);
  const lineGap = () => Math.max(4, Math.round(s() * 0.2));
  const radius = () => Math.ceil(barW() / 2);

  return (
    <View
      testID={props.testID ?? "brand-mark"}
      accessibilityLabel="Comonad"
      class={`flex-none flex-row items-center ${props.class ?? ""}`}
      style={{ height: s(), gap: gap() }}
    >
      <View class="bg-primary" style={{ width: barW(), height: barH(), borderRadius: radius() }} />
      <View style={{ gap: lineGap() }}>
        <View class="bg-foreground" style={{ width: topW(), height: lineH(), borderRadius: radius() }} />
        <View class="bg-muted-foreground opacity-45" style={{ width: botW(), height: lineH(), borderRadius: radius() }} />
      </View>
    </View>
  );
}

/** The Margin Mark app icon squircle, switching between Paper (light) and Night (dark). */
export function AppIcon(props: { size?: number; testID?: string; class?: string }) {
  const s = () => props.size ?? 44;
  return (
    <Image
      testID={props.testID ?? "app-icon"}
      class={`flex-none ${props.class ?? ""}`}
      style={{ width: s(), height: s() }}
      src={colorScheme() === "dark" ? iconDarkUrl : iconLightUrl}
    />
  );
}
