// The reading face Paper prefers: Newsreader, bundled under the SIL Open Font
// License so rendered Markdown has its serif on every platform. Importing the
// files registers them before the first frame; the family name is the one the
// platform reported.

import regular from "./reading-fonts/Newsreader-Regular.woff2";
import italic from "./reading-fonts/Newsreader-Italic.woff2";

/** The family name the bundled Newsreader files register. */
export const NEWSREADER_FAMILY: string = regular;

/** The italic file's family name (the same family, registered for emphasis). */
export const NEWSREADER_ITALIC_FAMILY: string = italic;

/** Whether both files registered the same family, as they should. */
export const NEWSREADER_REGISTERED = NEWSREADER_FAMILY === NEWSREADER_ITALIC_FAMILY;
