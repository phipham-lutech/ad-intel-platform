import { describe, expect, it } from "vitest";

import attributeIntel from "../../locales/vi/attributeIntel.json";

const sources = import.meta.glob<string>(
  ["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx", "!./mocks.ts", "!./catalog.ts"],
  { eager: true, query: "?raw", import: "default" },
);

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

const keysOf = (value: unknown, prefix = ""): string[] => {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keysOf(child, prefix === "" ? key : `${prefix}.${key}`));
};

describe("attribute intelligence strings", () => {
  it("keeps Vietnamese text out of the feature source", () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => VIETNAMESE.test(text))
      .map(([file]) => file);
    expect(Object.keys(sources).length).toBeGreaterThan(2);
    expect(offenders).toEqual([]);
  });

  it("references only translation keys that exist in the attributeIntel namespace", () => {
    const defined = new Set(keysOf(attributeIntel));
    const used = Object.values(sources).flatMap((text) =>
      [...text.matchAll(/\bta\(\s*"([A-Za-z][\w.]*)"/g)].map((match) => match[1] ?? ""),
    );
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((key) => !defined.has(key))).toEqual([]);
  });
});
