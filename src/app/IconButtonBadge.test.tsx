// The count badge on an icon button: a bare superscript number at the icon's
// top-right, one line at any count, capped at "99+", inside the button.

import { expect } from "nsh/test";
import { open, test } from "../testing/testing";

/** The text's height: one line of 10 pt at a line height of 1. */
const LINE = 10;

for (const [count, text] of [
  [5, "5"],
  [42, "42"],
  [500, "99+"],
  [12_000, "99+"],
] as const) {
  test(`a badge counting ${count} shows "${text}" on one line, at the icon's top-right`, async () => {
    const app = await open("../../fixtures/badge/Harness.tsx", { platform: "macos", width: 600, height: 120 });
    const id = `id:button-${count}`;
    await app.waitFor(`${id}-badge`);

    const button = app.layout(id)!;
    const icon = app.layout(`${id}-icon`)!;
    const badge = app.layout(`${id}-badge`)!;
    const label = app.layout(`${id}-badge-text`)!;
    expect(app.texts()).toContain(text);
    expect(label.height).toBe(LINE);
    // No pill: the badge is no bigger than its text.
    expect(badge.width).toBe(label.width);
    expect(badge.height).toBe(label.height);

    // Beside the icon, so over none of its strokes, and raised above its top.
    expect(label.x).toBeGreaterThanOrEqual(icon.x + icon.width);
    expect(label.y).toBeLessThan(icon.y);
    expect(label.y + label.height).toBeLessThan(icon.y + icon.height);

    // The button holds all of it, and the icon.
    expect(icon.x).toBeGreaterThanOrEqual(button.x);
    expect(label.y).toBeGreaterThanOrEqual(button.y);
    expect(label.x + label.width).toBeLessThanOrEqual(button.x + button.width);

    // The full count stays readable where the badge caps it.
    const full = count > 99 ? `Changes (${count})` : "Changes";
    expect(app.accessibility(id)?.label).toBe(full);
    await app.hover(id);
    await app.waitFor(`text:${full}`);
  });
}

test("a count on a large icon stays inside its button", async () => {
  const app = await open("../../fixtures/badge/Harness.tsx", { platform: "macos", width: 600, height: 120 });
  await app.waitFor("id:button-large-badge");
  const button = app.layout("id:button-large")!;
  const icon = app.layout("id:button-large-icon")!;
  const label = app.layout("id:button-large-badge-text")!;
  expect(label.y).toBeLessThan(icon.y);
  expect(label.y).toBeGreaterThanOrEqual(button.y);
  expect(icon.y + icon.height).toBeLessThanOrEqual(button.y + button.height);
});
