// The panes meet at a single border: nothing but the 1 px line lies between the
// tree and the text, or between the text and the right sidebar. The resize
// handles lie over those lines and take no room. On the macOS host this also
// writes docs/screenshots/hotfix/:
//
//     nsh test --target macos src/app/PaneLayout.test.tsx

import { expect } from "nsh/test";
import { FIXTURE, open, settleForScreenshot, test } from "../testing/testing";

const ROOT = decodeURIComponent(new URL("../../", import.meta.url).pathname).replace(/\/$/, "");
const SHOT = `${ROOT}/docs/screenshots/hotfix/after.png`;

for (const scheme of ["dark", "light"] as const) {
  test(`the tree, the text and the sidebar meet at one border (${scheme})`, async () => {
    const app = await open("../App.tsx", { width: 1200, height: 760, colorScheme: scheme, host: { params: { folder: FIXTURE } } });
    try {
      await app.waitFor("id:file-tree");
      await app.press("id:toggle-changes");
      await app.waitFor("id:sidebar");
      await settleForScreenshot(app);
      try {
        await app.screenshot(SHOT.replace(".png", `-${scheme}.png`));
      } catch {
        // A headless run has no pixels; the real host writes the file.
      }
      const tree = app.layout("id:tree-pane")!;
      const center = app.layout("id:center-pane")!;
      const sidebar = app.layout("id:sidebar")!;
      expect(Math.abs(center.x - (tree.x + tree.width))).toBeLessThanOrEqual(1);
      expect(Math.abs(sidebar.x - (center.x + center.width))).toBeLessThanOrEqual(1);
      // The handles are there to grab, over the borders.
      for (const [handle, edge] of [["tree-resize", center.x], ["sidebar-resize", sidebar.x]] as const) {
        const at = app.layout(`id:${handle}`)!;
        expect(at.x).toBeLessThan(edge);
        expect(at.x + at.width).toBeGreaterThan(edge);
      }
      // And they still drag, though they take no room.
      await app.drag("id:tree-resize", { x: 40 });
      await app.waitUntil(() => app.layout("id:tree-pane")!.width === tree.width + 40);
      await app.drag("id:sidebar-resize", { x: -40 });
      await app.waitUntil(() => app.layout("id:sidebar")!.width === sidebar.width + 40);
    } finally {
      app.dispose();
    }
  }, 60_000);
}
