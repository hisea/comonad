// A file or folder's icon in the chosen icon set. Comonad's own icons are
// monochrome SVGs tinted from the theme's category tokens; Material Icon
// Theme ships its colors in its files. A missing or broken SVG falls back to
// the set's default icon.

import { colorScheme, Image, signal, View } from "nsh";
import { DEFAULT_FONTS } from "../app/fontModel";
import { activeThemeId, fileIconTheme, fontSettings } from "../app/settings";
import { themeById } from "../app/theme";
import { zoomLevel } from "../app/zoom";
import { comonadFileIcon, comonadFolderIcon, iconColorToken } from "./comonadIconData";
import { comonadIconUrls } from "./comonad-icon-urls.generated";
import { fileIcon, folderIcon } from "./fileIcons";
import { materialIconData } from "./material-icons.generated";
import { materialIconUrls } from "./material-icon-urls.generated";

export function FileIcon(props: {
  /** The file or folder's name, not its path. */
  name: string;
  folder?: boolean;
  /** A folder is expanded (a value, or an accessor the tree can keep current). */
  open?: boolean | (() => boolean);
  /** The language the editor knows for the file, when there is one. */
  languageId?: string;
  testID?: string;
}) {
  const light = () => colorScheme() === "light";
  const open = () => (typeof props.open === "function" ? props.open() : (props.open ?? false));
  const comonad = () =>
    props.folder ? comonadFolderIcon(props.name, open()) : comonadFileIcon(props.name, props.languageId);
  const material = () =>
    props.folder
      ? folderIcon(props.name, open(), { light: light() })
      : fileIcon(props.name, { light: light(), languageId: props.languageId });
  const theme = () => themeById(activeThemeId())[colorScheme() === "dark" ? "dark" : "light"];
  const color = () =>
    (theme() as unknown as Record<string, string>)[iconColorToken(comonad().category)] ?? theme().foreground;
  // 16 points at the default interface size, and with it and the zoom after.
  const size = () => 16 * (fontSettings().uiSize / DEFAULT_FONTS.uiSize) * zoomLevel();
  const failed = signal(false);
  const src = () => {
    if (fileIconTheme() === "comonad") {
      const fallback = props.folder ? "folder" : "file";
      return comonadIconUrls[failed() ? fallback : comonad().id] ?? comonadIconUrls.file;
    }
    const fallback = props.folder ? materialIconData.folder : materialIconData.file;
    const icon = failed() ? fallback : material();
    return materialIconUrls[icon] ?? materialIconUrls[fallback] ?? "";
  };
  if (fileIconTheme() === "none") {
    return <View testID={props.testID} class="flex-none" style={{ width: size(), height: size() }} />;
  }
  return (
    <Image
      testID={props.testID}
      class="flex-none"
      style={{
        width: size(),
        height: size(),
        ...(fileIconTheme() === "comonad" ? { tintColor: color() } : {}),
      }}
      src={src()}
      onError={() => failed.set(true)}
    />
  );
}
