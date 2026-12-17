import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { i18n } from "../../i18n";

import { ATTRIBUTE_NAMES } from "./attributes";

const ROOT = join(process.cwd(), "src/features/creatives");
const VIETNAMESE = new RegExp(
  ["[àáảãạăằắẳẵặâầấẩẫậ", "èéẻẽẹêềếểễệìíỉĩị", "òóỏõọôồốổỗộơờớởỡợ", "ùúủũụưừứửữựỳýỷỹỵđ]"].join(""),
  "i",
);
const STATIC_KEY = /\bt\(\s*["']([A-Za-z0-9_.]+)["']/g;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && name !== "testing.tsx" ? [path] : [];
  });

describe("creatives i18n", () => {
  it("has no Vietnamese text hardcoded outside the locale files", () => {
    expect(sources(ROOT).length).toBeGreaterThan(10);
    const offenders = sources(ROOT).filter((path) => VIETNAMESE.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("defines every statically referenced key in the creatives namespace", () => {
    const missing: string[] = [];
    for (const path of sources(ROOT)) {
      for (const match of readFileSync(path, "utf8").matchAll(STATIC_KEY)) {
        const key = match[1] ?? "";
        if (!i18n.exists(key, { ns: "creatives" }) && !i18n.exists(key, { ns: "components" }))
          missing.push(`${path}:${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("resolves every attribute, source and link-source label", () => {
    for (const name of ATTRIBUTE_NAMES) {
      expect(i18n.exists(`attributes.names.${name}`, { ns: "creatives" })).toBe(true);
    }
    expect(ATTRIBUTE_NAMES).toContain("character");
    expect(i18n.t("attributes.names.character", { ns: "creatives" })).toBe("Character");
    for (const key of ["manual", "enrichment", "naming", "ai"])
      expect(i18n.exists(`source.${key}`, { ns: "creatives" })).toBe(true);
    for (const key of ["enrichment", "phash", "manual"])
      expect(i18n.exists(`media.linkSource.${key}`, { ns: "creatives" })).toBe(true);
    for (const key of ["video", "image", "playable"])
      expect(i18n.exists(`kind.${key}`, { ns: "creatives" })).toBe(true);
  });
});
