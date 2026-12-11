// A file or folder's Material Icon Theme icon. The SVG imports are loaded
// once by the generated URL table and reused by every row; a missing or
// broken SVG falls back to the theme's default icon.

import { colorScheme, Image, signal } from "nsh";
import { DEFAULT_FONTS } from "../app/fontModel";
import { fontSettings } from "../app/settings";
import { zoomLevel } from "../app/zoom";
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
  const icon = () =>
    props.folder
      ? folderIcon(props.name, typeof props.open === "function" ? props.open() : (props.open ?? false), { light: light() })
      : fileIcon(props.name, { light: light(), languageId: props.languageId });
  const fallback = () => (props.folder ? materialIconData.folder : materialIconData.file);
  const fallbackUrl = () => materialIconUrls[fallback()] ?? materialIconUrls[materialIconData.file] ?? "";
  const failed = signal<string | null>(null);
  const src = () => {
    const name = failed() ?? icon();
    return materialIconUrls[name] ?? fallbackUrl();
  };
  // 16 points at the default interface size, and with it and the zoom after.
  const size = () => 16 * (fontSettings().uiSize / DEFAULT_FONTS.uiSize) * zoomLevel();
  return (
    <Image
      testID={props.testID}
      class="flex-none"
      style={{ width: size(), height: size() }}
      src={src()}
      onError={() => {
        if (failed() === null) failed.set(fallback());
      }}
    />
  );
}
