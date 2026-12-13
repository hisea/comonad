import { expect } from "nsh/test";
import {
  normalizeZoom,
  scaledLine,
  scaledSize,
  stepZoom,
  themeForZoom,
  ZOOM_LEVELS,
  zoomLabel,
} from "./zoom";
import { test } from "../testing/testing";

test("zoom steps in and out through the levels", () => {
  expect(ZOOM_LEVELS).toEqual([0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]);
  expect(stepZoom(1, 1)).toBe(1.1);
  expect(stepZoom(1.1, 1)).toBe(1.25);
  expect(stepZoom(1.25, -1)).toBe(1.1);
  expect(stepZoom(1.5, -1)).toBe(1.25);
  expect(stepZoom(0.9, -1)).toBe(0.8);
});

test("zoom stays at the limits", () => {
  expect(stepZoom(2, 1)).toBe(2);
  expect(stepZoom(0.8, -1)).toBe(0.8);
  expect(normalizeZoom(1.24)).toBe(1.25);
  expect(normalizeZoom(0.1)).toBe(0.8);
  expect(normalizeZoom(Number.NaN)).toBe(1);
});

test("the level is shown as a percentage", () => {
  expect(zoomLabel(1)).toBe("100%");
  expect(zoomLabel(1.1)).toBe("110%");
  expect(zoomLabel(0.8)).toBe("80%");
});

test("a theme's text tokens and row heights follow the level", () => {
  expect(scaledSize(13, 1.1)).toBe(14.3);
  expect(scaledLine(20, 1.1)).toBe(22);
  const base = themeForZoom(1).cssVars.theme!;
  const large = themeForZoom(1.5).cssVars.theme!;
  expect(base["text-sm"]).toBe("13px");
  expect(base["text-h1"]).toBe("30px");
  expect(large["text-sm"]).toBe("19.5px");
  expect(large["text-h1"]).toBe("45px");
  expect(large["text-code"]).toBe("20.3px");
  expect(themeForZoom(0.8).cssVars.theme!["text-base"]).toBe("10.4px");
});
