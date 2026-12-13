import { expect } from "nsh/test";
import { COLOR_THEMES, NEUTRAL_DARK, NEUTRAL_LIGHT, themeById, type ThemeColors } from "./theme";
import { importThemeColors } from "./themeImport";
import { test } from "../testing/testing";

/** A color's channels, from `#rrggbb` or `#rrggbbaa`. */
function rgb(color: string): [number, number, number] {
  const hex = color.replace("#", "");
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
}

/** WCAG relative luminance. */
function luminance(color: string): number {
  const channel = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** The contrast ratio between two opaque colors, 1 to 21. */
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** `over` drawn at `alpha` over `under`, as Tailwind's `/NN` opacity does. */
function blend(over: string, under: string, alpha: number): string {
  const a = rgb(over);
  const b = rgb(under);
  const mixed = a.map((c, i) => c * alpha + b[i] * (1 - alpha));
  return "#" + mixed.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
}

/** The alpha of `#rrggbbaa`, 1 for `#rrggbb`. */
function alpha(color: string): number {
  const hex = color.replace("#", "");
  return hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
}

/** The annotation card's title colors, by appearance (Tailwind yellow/red/green *-800 and *-300). */
const ANNOTATION_TITLE = { light: "#854d0e", dark: "#fde047" };
const DELETION_TITLE = { light: "#b91c1c", dark: "#fca5a5" };
const INSERTION_TITLE = { light: "#166534", dark: "#bbf7d0" };

function eachTheme(check: (theme: (typeof COLOR_THEMES)[number], colors: ThemeColors, scheme: "light" | "dark") => void) {
  for (const theme of COLOR_THEMES) {
    check(theme, theme.light, "light");
    check(theme, theme.dark, "dark");
  }
}

test("every theme defines every UI token for both appearances", () => {
  const tokens = Object.keys(NEUTRAL_LIGHT).sort();
  for (const theme of COLOR_THEMES) {
    for (const [scheme, colors] of [
      ["light", theme.light],
      ["dark", theme.dark],
    ] as const) {
      expect([`${theme.id} ${scheme}`, Object.keys(colors).sort()]).toEqual([`${theme.id} ${scheme}`, tokens]);
      for (const token of tokens) {
        const value = (colors as unknown as Record<string, string>)[token];
        expect([`${theme.id} ${scheme} ${token}`, /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)]).toEqual([
          `${theme.id} ${scheme} ${token}`,
          true,
        ]);
      }
    }
  }
});

/** CIELAB (D65) of an opaque color. */
function lab(color: string): [number, number, number] {
  const [r, g, b] = rgb(color).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** CIE76 delta-E: about 2 is just visible side by side. */
function deltaE(a: string, b: string): number {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

test("the toolbar and tree are a small, visible tone step from the editor", () => {
  eachTheme((theme, c, scheme) => {
    const at = `${theme.id} ${scheme}`;
    // 1.7 admits the designed dark themes' steps (Night's mocks are about 1.9).
    const step = deltaE(c.chrome, c.background);
    expect([at, step >= 1.7 && step <= 12]).toEqual([at, true]);
  });
});

test("the selected row shows in the tree and the sidebar", () => {
  eachTheme((theme, c, scheme) => {
    const at = `${theme.id} ${scheme}`;
    expect([`${at} tree`, deltaE(c.accent, c.chrome) >= 2]).toEqual([`${at} tree`, true]);
    expect([`${at} sidebar`, deltaE(c["sidebar-accent"], c.sidebar) >= 2]).toEqual([`${at} sidebar`, true]);
  });
});

test("no theme but Comonad paints its surfaces with Comonad's greys", () => {
  const own = themeById("comonad");
  eachTheme((theme, c, scheme) => {
    if (theme.id === "comonad") return;
    for (const token of ["window", "chrome", "sidebar"] as const) {
      const at = `${theme.id} ${scheme} ${token}`;
      expect([at, c[token] === own[scheme][token]]).toEqual([at, false]);
    }
  });
});

test("every surface's text and icons read at AA in every variant", () => {
  eachTheme((theme, c, scheme) => {
    const at = `${theme.id} ${scheme}`;
    const surfaces = [c.background, c.card, c.chrome, c.sidebar, c.muted] as const;
    for (const surface of surfaces) {
      expect([`${at} foreground on ${surface}`, contrast(c.foreground, surface) >= 4.5]).toEqual([
        `${at} foreground on ${surface}`,
        true,
      ]);
      expect([`${at} muted on ${surface}`, contrast(c["muted-foreground"], surface) >= 4.5]).toEqual([
        `${at} muted on ${surface}`,
        true,
      ]);
    }
    expect([`${at} card text`, contrast(c["card-foreground"], c.card) >= 4.5]).toEqual([`${at} card text`, true]);
    expect([`${at} popover text`, contrast(c["popover-foreground"], c.popover) >= 4.5]).toEqual([
      `${at} popover text`,
      true,
    ]);
    expect([`${at} accent text`, contrast(c["accent-foreground"], c.accent) >= 4.5]).toEqual([
      `${at} accent text`,
      true,
    ]);
    expect([`${at} sidebar text`, contrast(c["sidebar-foreground"], c.sidebar) >= 4.5]).toEqual([
      `${at} sidebar text`,
      true,
    ]);
    const selected = blend(c.selection, c.background, alpha(c.selection));
    expect([`${at} selected code text`, contrast(c.foreground, selected) >= 4.5]).toEqual([
      `${at} selected code text`,
      true,
    ]);
    for (const token of [
      "icon-code",
      "icon-markup",
      "icon-data",
      "icon-config",
      "icon-docs",
      "icon-media",
      "icon-test",
      "icon-build",
      "icon-default",
      "icon-folder",
    ] as const) {
      for (const surface of [c.chrome, c.sidebar, c.background, c.accent] as const) {
        expect([`${at} ${token} on ${surface}`, contrast(c[token], surface) >= 3]).toEqual([
          `${at} ${token} on ${surface}`,
          true,
        ]);
      }
    }
  });
});

test("every theme reads: text, muted text and primary buttons meet WCAG AA", () => {
  eachTheme((theme, c, scheme) => {
    const at = `${theme.id} ${scheme}`;
    expect([at, contrast(c.foreground, c.background) >= 4.5]).toEqual([at, true]);
    expect([at, contrast(c["muted-foreground"], c.background) >= 4.5]).toEqual([at, true]);
    expect([at, contrast(c["primary-foreground"], c.primary) >= 4.5]).toEqual([at, true]);
    expect([at, contrast(c["primary-fill-foreground"], c["primary-fill"]) >= 4.5]).toEqual([at, true]);
  });
});

test("Night dark's teal is soft, readable as text and quiet as a fill", () => {
  const c = themeById("night").dark;
  for (const token of ["primary", "ring", "caret", "sidebar-primary", "sidebar-ring"] as const) {
    expect([token, c[token]]).toEqual([token, "#4cc5a4"]);
  }
  for (const surface of [c.background, c.card, c.popover]) {
    expect([surface, contrast(c.primary, surface) >= 4.5]).toEqual([surface, true]);
  }
  expect([c["primary-fill"], c["primary-fill-foreground"]]).toEqual(["#235a4c", "#e6f2ef"]);
  expect(contrast(c["primary-fill-foreground"], c["primary-fill"]) >= 4.5).toBe(true);
});

test("find matches and the current match keep the code readable", () => {
  eachTheme((theme, c, scheme) => {
    for (const token of ["find", "find-current"] as const) {
      const behind = blend(c[token], c.background, alpha(c[token]));
      const ratio = contrast(c.foreground, behind);
      expect([`${theme.id} ${scheme} ${token}`, ratio >= 4.5]).toEqual([`${theme.id} ${scheme} ${token}`, true]);
    }
  });
});

test("diff row tints keep the code readable on every theme", () => {
  eachTheme((theme, c, scheme) => {
    for (const token of ["diff-added", "diff-removed", "diff-added-strong", "diff-removed-strong"] as const) {
      const behind = blend(c[token], c.background, alpha(c[token]));
      const ratio = contrast(c.foreground, behind);
      expect([`${theme.id} ${scheme} ${token}`, ratio >= 4.5]).toEqual([`${theme.id} ${scheme} ${token}`, true]);
    }
  });
});

test("change colors read on the sidebar and the selected row", () => {
  eachTheme((theme, c, scheme) => {
    for (const token of ["change-added", "change-untracked", "change-modified", "change-renamed", "change-deleted"] as const) {
      const at = `${theme.id} ${scheme} ${token}`;
      expect([`${at} sidebar`, contrast(c[token], c.sidebar) >= 3]).toEqual([`${at} sidebar`, true]);
      expect([`${at} selected`, contrast(c[token], c.accent) >= 3]).toEqual([`${at} selected`, true]);
    }
  });
});

test("annotation titles and suggestion lines stay readable on every theme", () => {
  eachTheme((theme, c, scheme) => {
    const card = blend(c.muted, c.background, 0.6);
    for (const [name, title] of [
      ["comment", ANNOTATION_TITLE[scheme]],
      ["deletion", DELETION_TITLE[scheme]],
      ["insertion", INSERTION_TITLE[scheme]],
    ] as const) {
      const ratio = contrast(title, card);
      expect([`${theme.id} ${scheme} ${name}`, ratio >= 4.5]).toEqual([`${theme.id} ${scheme} ${name}`, true]);
    }
    // A suggested insertion drawn as lines: green text on a faint green tint.
    const inserted = blend("#22c55e", c.background, 0.1);
    expect([`${theme.id} ${scheme} insertion body`, contrast(INSERTION_TITLE[scheme], inserted) >= 4.5]).toEqual([
      `${theme.id} ${scheme} insertion body`,
      true,
    ]);
  });
});

test("an imported theme's colors map onto the app's UI tokens", () => {
  const mapped = importThemeColors(
    [
      { key: "editor.background", value: "#101010" },
      { key: "editor.foreground", value: "#eeeeee" },
      { key: "sideBar.background", value: "#0b0e11" },
      { key: "button.background", value: "#4c7899" },
      { key: "panel.border", value: "#333333" },
      { key: "editor.findMatchBackground", value: "#ffcc0080" },
    ],
    NEUTRAL_DARK,
  );
  expect(mapped.background).toBe("#101010");
  expect(mapped.foreground).toBe("#eeeeee");
  expect(mapped.card).toBe("#0b0e11");
  expect(mapped.primary).toBe("#4c7899");
  expect(mapped["primary-fill"]).toBe("#4c7899");
  expect(mapped["primary-fill-foreground"]).toBe(mapped["primary-foreground"]);
  expect(mapped.border).toBe("#333333");
  expect(mapped.find).toBe("#ffcc0080");
  expect(mapped["change-modified"]).toBe(NEUTRAL_DARK["change-modified"]);
  expect(
    importThemeColors([{ key: "gitDecoration.modifiedResourceForeground", value: "#d18616" }], NEUTRAL_DARK)[
      "change-modified"
    ],
  ).toBe("#d18616");
  // A color the theme did not give keeps the built-in base.
  expect(mapped.destructive).toBe(NEUTRAL_DARK.destructive);
});

test("an imported theme without chrome colors steps them from its own editor color", () => {
  const mapped = importThemeColors(
    [
      { key: "editor.background", value: "#002b36" },
      { key: "editor.foreground", value: "#eee8d5" },
    ],
    NEUTRAL_DARK,
  );
  for (const token of ["chrome", "sidebar"] as const) {
    const step = deltaE(mapped[token], mapped.background);
    expect([token, step >= 1.7 && step <= 12]).toEqual([token, true]);
  }
});
