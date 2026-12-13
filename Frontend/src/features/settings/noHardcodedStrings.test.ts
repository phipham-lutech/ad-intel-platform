import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ]/i;
const ROOT = import.meta.dirname;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "mocks" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/(\.test|test-support)\.tsx?$/.test(name) ? [path] : [];
  });

describe("settings features", () => {
  it("keep Vietnamese UI text in locales, never in source files", () => {
    const offenders = sources(ROOT).filter((file) => VIETNAMESE.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
