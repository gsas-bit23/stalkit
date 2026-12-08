import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTheme, resolveTheme } from "@/lib/theme";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");
const css = read("app/globals.css");

const block = (start: string) => {
  const i = css.indexOf(start);
  return css.slice(i, css.indexOf("\n}", i));
};
const vars = (src: string) =>
  Object.fromEntries([...src.matchAll(/(--color-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const light = vars(block("@theme static {"));
const dark = vars(block('html[data-theme="dark"] {'));

function lum(hex: string) {
  const c = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

function tsx(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsx(p) : p.endsWith(".tsx") ? [p] : [];
  });
}

describe("dark mode", () => {
  it("reads the cookie, defaulting to light", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme(undefined)).toBe("light");
    expect(parseTheme("<script>")).toBe("light");
  });

  it("follows the device unless the user picked: pick, then client hint, then last-seen, then light", () => {
    expect(resolveTheme(undefined, '"dark"', undefined)).toBe("dark");
    expect(resolveTheme("light", '"dark"', "dark")).toBe("light");
    expect(resolveTheme("dark", '"light"', "light")).toBe("dark");
    expect(resolveTheme(undefined, null, "dark")).toBe("dark");
    expect(resolveTheme(undefined, '"light"', "dark")).toBe("light");
    expect(resolveTheme(undefined, null, undefined)).toBe("light");
    expect(resolveTheme("bogus", "bogus", "bogus")).toBe("light");
    const cfg = read("next.config.ts");
    for (const h of ["Accept-CH", "Critical-CH", "Vary"]) expect(cfg).toMatch(new RegExp(`key: "${h}", value: "Sec-CH-Prefers-Color-Scheme"`));
    expect(read("components/providers.tsx")).toContain("<ThemeSync />");
  });

  it("server sets data-theme from the cookie; both headers have the switch", () => {
    expect(read("app/layout.tsx")).toMatch(/data-theme=\{theme\}/);
    expect(read("components/shell.tsx")).toContain("<ThemeToggle");
    expect(read("components/landing/LandingNav.tsx")).toContain("<ThemeToggle");
    expect(read("components/shell.tsx")).toMatch(/bg-accent-deep[^"]*text-white dark:text-bg/);
  });

  it("every color token has a dark value", () => {
    expect(Object.keys(light).length).toBeGreaterThan(15);
    for (const k of Object.keys(light)) expect(dark[k], `${k} has no dark value`).toBeDefined();
  });

  it("dark text keeps WCAG AA contrast", () => {
    const pairs: [string, string, number][] = [
      ["--color-ink", "--color-panel", 7], ["--color-ink", "--color-bg", 7],
      ["--color-dim", "--color-panel", 4.5], ["--color-accent-deep", "--color-panel", 4.5],
      ["--color-up", "--color-up-bg", 4.5], ["--color-down", "--color-down-bg", 4.5],
      ["--color-warn-ink", "--color-warn-bg", 4.5], ["--color-accent-ink", "--color-raised", 4.5],
      ["--color-bg", "--color-accent-deep", 4.5], // count badges: dark text on the light dark-mode accent
    ];
    for (const [fg, bg, min] of pairs) {
      expect(contrast(dark[fg], dark[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
    }
  });

  it("components use color tokens, not hard-coded Tailwind hex colors", () => {
    for (const f of [...tsx(resolve(ROOT, "app")), ...tsx(resolve(ROOT, "components"))]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/(?:bg|text|border|via|from|to)-\[#[0-9A-Fa-f]{6}/);
    }
  });

  it("has a link preview card with alt text and an absolute base URL", () => {
    for (const f of ["app/opengraph-image.png", "app/twitter-image.png", "app/opengraph-image.alt.txt", "app/twitter-image.alt.txt", "docs/home-light-dark.png"]) {
      expect(statSync(resolve(ROOT, f)).size, f).toBeGreaterThan(50);
    }
    expect(read("app/layout.tsx")).toContain("metadataBase");
    expect(read("README.md")).toContain("docs/home-light-dark.png");
  });
});
