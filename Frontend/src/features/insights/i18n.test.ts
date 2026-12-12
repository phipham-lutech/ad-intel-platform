import { describe, expect, it } from "vitest";

import insights from "../../locales/vi/insights.json";

const sources = import.meta.glob<string>(["./*.ts", "./*.tsx", "!./*.test.ts", "!./*.test.tsx", "!./mocks.ts"], {
  eager: true,
  query: "?raw",
  import: "default",
});

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

const keysOf = (value: unknown, prefix = ""): string[] => {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keysOf(child, prefix === "" ? key : `${prefix}.${key}`));
};

describe("insights feature strings", () => {
  it("keeps Vietnamese text out of the feature source", () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => VIETNAMESE.test(text))
      .map(([file]) => file);
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });

  it("references only translation keys that exist in the insights namespace", () => {
    const defined = new Set(keysOf(insights));
    const used = Object.values(sources).flatMap((text) =>
      [...text.matchAll(/\bt\(\s*"([A-Za-z][\w.]*)"/g)].map((match) => match[1] ?? ""),
    );
    const missing = used.filter((key) => !defined.has(key));
    expect(used.length).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });
});
