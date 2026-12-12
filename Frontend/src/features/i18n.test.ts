import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { i18n } from "../i18n";

const ROOT = join(process.cwd(), "src", "features");
const FEATURES = ["overview", "campaigns"];
const NAMESPACES = ["overview", "campaigns", "common", "components"];
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const SKIPPED_DIRS = new Set(["mocks"]);

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return SKIPPED_DIRS.has(name) ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

const featureFiles = (): string[] => FEATURES.flatMap((feature) => sourceFiles(join(ROOT, feature)));

describe("feature strings", () => {
  it("keeps Vietnamese text out of overview and campaigns source files", () => {
    const offenders = featureFiles().filter((file) => VIETNAMESE.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("resolves every static translation key the features use in a locale file", () => {
    const keys = featureFiles().flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\bt[a-z]?\("([a-zA-Z0-9_.]+)"/g)].map((match) => match[1] ?? ""),
    );
    expect(keys.length).toBeGreaterThan(40);
    const missing = keys.filter((key) => !NAMESPACES.some((ns) => i18n.exists(key, { ns })));
    expect(missing).toEqual([]);
  });
});
