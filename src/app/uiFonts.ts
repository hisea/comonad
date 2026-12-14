// The faces the screens are designed in, bundled under the SIL Open Font
// License: Inter for the interface and JetBrains Mono for code. Importing the
// files registers them before the first frame; the weights of a family are
// separate files under one name.

import inter from "./ui-fonts/Inter-Regular.woff2";
import "./ui-fonts/Inter-Italic.woff2";
import "./ui-fonts/Inter-Medium.woff2";
import "./ui-fonts/Inter-SemiBold.woff2";
import "./ui-fonts/Inter-Bold.woff2";
import mono from "./ui-fonts/JetBrainsMono-Regular.woff2";
import "./ui-fonts/JetBrainsMono-Italic.woff2";
import "./ui-fonts/JetBrainsMono-Medium.woff2";
import "./ui-fonts/JetBrainsMono-SemiBold.woff2";
import "./ui-fonts/JetBrainsMono-Bold.woff2";
import "./ui-fonts/JetBrainsMono-BoldItalic.woff2";

/** The interface's family. */
export const UI_FAMILY: string = inter;

/** The code font's family while the setting is the default. */
export const CODE_FAMILY: string = mono;
