// One Lucide icon, drawn as a template and tinted by the theme. Lucide's
// icons are ISC licensed; only the ones in `iconNames.ts` are bundled. The
// size follows the interface font size and the app-wide zoom, as the file
// tree's icons do.

import { colorScheme, computed, Image } from "nsh";
import { DEFAULT_FONTS } from "./fontModel";
import { activeThemeId, fontSettings } from "./settings";
import { themeById } from "./theme";
import { zoomLevel } from "./zoom";
import { iconUrls } from "./icons.generated";
import type { IconName } from "./iconNames";

/** Which theme color an icon takes. */
export type IconTone = "foreground" | "muted" | "accent" | "primary" | "on-primary" | "destructive" | "added";

/** An icon's size in points at the default interface size and zoom. */
export function iconSize(): number {
  return 16 * (fontSettings().uiSize / DEFAULT_FONTS.uiSize) * zoomLevel();
}

export function Icon(props: {
  name: IconName;
  /** The theme color: `muted` for quiet chrome, `foreground` for an active control. */
  tone?: IconTone;
  /** Points; by default 16 at the default interface size, scaling with it and the zoom. */
  size?: number;
  /** A color of its own, over the theme tone (a marker's, not a control's). */
  color?: string;
  testID?: string;
  class?: string;
}) {
  const color = computed(() => {
    if (props.color) return props.color;
    const theme = themeById(activeThemeId());
    const colors = colorScheme() === "dark" ? theme.dark : theme.light;
    switch (props.tone ?? "muted") {
      case "foreground":
        return colors.foreground;
      case "accent":
        return colors["accent-foreground"];
      case "primary":
        return colors.primary;
      case "on-primary":
        return colors["primary-fill-foreground"];
      case "destructive":
        return colors.destructive;
      case "added":
        return colors["change-added"];
      default:
        return colors["muted-foreground"];
    }
  });
  const size = () => props.size ?? iconSize();
  return (
    <Image
      testID={props.testID}
      class={`flex-none ${props.class ?? ""}`}
      style={{ width: size(), height: size(), tintColor: color() }}
      src={iconUrls[props.name]}
    />
  );
}
