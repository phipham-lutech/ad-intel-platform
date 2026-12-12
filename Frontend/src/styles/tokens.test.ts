import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, file), "utf8");

const tokens = read("tokens.css");

const tokenValue = (name: string): string | undefined => {
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens);
  return match?.[1]?.trim().toUpperCase();
};

describe("design tokens", () => {
  it("defines the brand primary and page background", () => {
    expect(tokenValue("primary")).toBe("#2F5EC4");
    expect(tokenValue("background")).toBe("#F6F8FC");
  });

  it.each([
    ["primary-hover", "#244BA0"],
    ["foreground", "#111A2E"],
    ["surface", "#FFFFFF"],
    ["surface-muted", "#EEF1F5"],
    ["border", "#E4E7EC"],
    ["foreground-muted", "#5B6678"],
    ["success", "#11743A"],
    ["warning", "#A14A07"],
    ["destructive", "#B42318"],
    ["focus-ring", "#2F5EC4"],
    ["platform-meta", "#2F5EC4"],
    ["platform-google", "#0E9384"],
    ["platform-tiktok", "#7A5AF8"],
  ])("defines --%s as %s", (name, value) => {
    expect(tokenValue(name)).toBe(value);
  });

  it("uses Be Vietnam Pro with a system fallback", () => {
    expect(tokenValue("font-ui")).toBe('"BE VIETNAM PRO", SYSTEM-UI, SANS-SERIF');
  });
});

describe("tailwind theme mapping", () => {
  const css = read("index.css");

  it("maps utilities to the semantic tokens", () => {
    expect(css).toContain("--color-primary: var(--primary)");
    expect(css).toContain("--color-background: var(--background)");
    expect(css).toContain("--font-sans: var(--font-ui)");
  });

  it("keeps the root font size at the browser default so rem spacing stays on a 4px grid", () => {
    expect(css).not.toMatch(/html\s*\{[^}]*font-size/);
    expect(css).toMatch(/body\s*\{[^}]*font-size:\s*14px/);
  });

  it("applies tabular numerals through a num utility", () => {
    expect(css).toMatch(/@utility\s+num\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });
});

describe("index.html", () => {
  it("loads Be Vietnam Pro 400/500/600 from Google Fonts", () => {
    const html = read("../../index.html");
    expect(html).toContain("fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600");
    expect(html).toContain('lang="vi"');
  });
});
