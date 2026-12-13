// The count badge on an icon button: one line at any count, capped at "99+",
// sitting on the icon's corner.

import { expect } from "nsh/test";
import { open, test } from "../testing/testing";

/** The pill's height, and its text's: one line of 10 pt at a line height of 1. */
const PILL = 14;
const LINE = 10;

for (const [count, text] of [
  [5, "5"],
  [42, "42"],
  [500, "99+"],
  [12_000, "99+"],
] as const) {
  test(`a badge counting ${count} shows "${text}" on one line, on the icon's corner`, async () => {
    const app = await open("../../fixtures/badge/Harness.tsx", { platform: "macos", width: 600, height: 120 });
    const id = `id:button-${count}`;
    await app.waitFor(`${id}-badge`);

    const pill = app.layout(`${id}-badge`)!;
    const label = app.layout(`${id}-badge-text`)!;
    expect(app.texts()).toContain(text);
    expect(pill.height).toBe(PILL);
    expect(label.height).toBe(LINE);
    // The pill grew to fit its text.
    expect(label.x).toBeGreaterThanOrEqual(pill.x);
    expect(label.x + label.width).toBeLessThanOrEqual(pill.x + pill.width);
    expect(pill.width).toBeGreaterThanOrEqual(PILL);

    // It overlaps no more than the icon's top edge, which the glyph leaves blank.
    const icon = app.layout(`${id}-icon`)!;
    expect(pill.y + pill.height - icon.y).toBeLessThanOrEqual(2);
    expect(pill.x + pill.width).toBeGreaterThan(icon.x + icon.width);

    // The full count stays readable where the badge caps it.
    const full = count > 99 ? `Changes (${count})` : "Changes";
    expect(app.accessibility(id)?.label).toBe(full);
    await app.hover(id);
    await app.waitFor(`text:${full}`);
  });
}
