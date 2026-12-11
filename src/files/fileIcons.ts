// The app's Material Icon Theme lookup: the generated tables, resolved with
// the same rules the theme uses.

import { materialIconData, materialIconVersion } from "./material-icons.generated";
import { resolveFileIcon, resolveFolderIcon } from "./fileIconData";

export { materialIconVersion };
export { openFolderIcon } from "./fileIconData";

/** The icon of a file: its exact name, then its longest extension, then its
 * language, then the default file icon. */
export function fileIcon(
  name: string,
  options: { readonly light?: boolean; readonly languageId?: string } = {},
): string {
  return resolveFileIcon(materialIconData, name, options);
}

/** The icon of a folder: its name, or the default folder icons; the open form
 * when it is expanded. */
export function folderIcon(
  name: string,
  open: boolean,
  options: { readonly light?: boolean } = {},
): string {
  return resolveFolderIcon(materialIconData, name, open, options);
}
