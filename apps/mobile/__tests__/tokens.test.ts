import { readFileSync } from "node:fs";
import { join } from "node:path";
import { colors, status, type Palette } from "../src/tokens";

const css = readFileSync(join(__dirname, "../src/tokens.css"), "utf8");

const VAR_NAMES: Record<keyof Palette, string> = {
  bg: "bg",
  surface: "surface",
  raised: "raised",
  border: "border",
  borderStrong: "border-strong",
  text: "text",
  text2: "text-2",
  text3: "text-3",
  accent: "accent",
  onAccent: "on-accent",
};

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

function declared(body: string, name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body);
  expect(match).not.toBeNull();
  return match![1]!.toLowerCase();
}

describe("tokens.ts matches tokens.css", () => {
  const themes = { dark: block('[data-theme="dark"]'), light: block('[data-theme="light"]') };
  for (const theme of ["dark", "light"] as const) {
    it(`${theme} palette`, () => {
      const entries = Object.entries(VAR_NAMES) as [keyof Palette, string][];
      expect(entries.length).toBe(Object.keys(colors[theme]).length);
      for (const [key, cssName] of entries) {
        expect(colors[theme][key].toLowerCase()).toBe(declared(themes[theme], cssName));
      }
    });
  }

  it("status colors", () => {
    const theme = block("@theme");
    for (const [key, value] of Object.entries(status)) {
      expect(value).toBe(declared(theme, `color-${key}`));
    }
    expect(Object.keys(status).length).toBe(4);
  });
});
