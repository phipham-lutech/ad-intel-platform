import {
  CREATIVE_ATTRIBUTES,
  aspectRatioFromName,
  isCreativeAttribute,
  normalizeName,
  parseCreativeName,
  sourcePriority,
  validateConvention,
  checkConvention,
} from "./index";

import type { AttributeCatalog, NamingConventionSpec } from "./index";

const CONVENTION: NamingConventionSpec = {
  separator: "_",
  fields: [
    { attribute: "format", position: 1 },
    { attribute: "hook_type", position: 2 },
    { attribute: "aspect_ratio", position: 3 },
    { attribute: "hook_seconds", position: 4 },
  ],
};

const CATALOG: AttributeCatalog = {
  format: ["ugc", "motion"],
  hook_type: ["question", "shock", "câu hỏi"],
  aspect_ratio: ["9x16", "1x1"],
};

describe("normalizeName", () => {
  it("brings decomposed Vietnamese letters to NFC and trims", () => {
    const decomposed = "  Câu hỏí ".normalize("NFD");
    expect(normalizeName(decomposed)).toBe("Câu hỏí".normalize("NFC"));
    expect(normalizeName(decomposed)).toBe(normalizeName(decomposed.normalize("NFC")));
  });
});

describe("parseCreativeName", () => {
  it("splits a matching name into attributes", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC_question_9x16_3", CATALOG)).toEqual({
      matched: true,
      attributes: { format: "ugc", hook_type: "question", aspect_ratio: "9x16", hook_seconds: "3" },
    });
  });

  it("ignores tokens after the last mapped position", () => {
    const result = parseCreativeName(CONVENTION, "BS_UGC_question_9x16_3_v2_final", CATALOG);
    expect(result.matched).toBe(true);
  });

  it("does not match when the name has fewer tokens than the convention needs", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC_question", CATALOG)).toEqual({
      matched: false,
      reason: "TOKEN_COUNT",
    });
  });

  it("does not match, and assigns nothing, when one value is outside the catalog", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC_mystery_9x16_3", CATALOG)).toEqual({
      matched: false,
      reason: "VALUE_NOT_IN_CATALOG",
      attribute: "hook_type",
    });
  });

  it("does not match an empty mapped token", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC__9x16_3", CATALOG)).toEqual({
      matched: false,
      reason: "EMPTY_TOKEN",
      attribute: "hook_type",
    });
  });

  it("does not match a non numeric hook_seconds", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC_question_9x16_abc", CATALOG)).toEqual({
      matched: false,
      reason: "INVALID_NUMBER",
      attribute: "hook_seconds",
    });
  });

  it("compares case and dash insensitively and returns the catalog spelling", () => {
    const catalog: AttributeCatalog = { ...CATALOG, hook_type: ["before_after"] };
    const result = parseCreativeName(CONVENTION, "BS_UGC_Before-After_9x16_3", catalog);
    expect(result).toMatchObject({ matched: true, attributes: { hook_type: "before_after" } });
  });

  it("gives the same result for a Vietnamese name in NFD and in NFC", () => {
    const vi: NamingConventionSpec = { separator: "_", fields: [{ attribute: "hook_type", position: 1 }] };
    const nfc = "BS_Câu hỏi_9x16".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfd).not.toBe(nfc);
    const fromNfc = parseCreativeName(vi, nfc, CATALOG);
    const fromNfd = parseCreativeName(vi, nfd, CATALOG);
    expect(fromNfc).toEqual({ matched: true, attributes: { hook_type: "câu hỏi" } });
    expect(fromNfd).toEqual(fromNfc);
  });

  it("matches an NFD separator against an NFC name", () => {
    const spec: NamingConventionSpec = {
      separator: "·".normalize("NFD"),
      fields: [{ attribute: "format", position: 0 }],
    };
    expect(parseCreativeName(spec, "ugc·x", CATALOG)).toMatchObject({ matched: true });
  });

  it("splits on a space separator instead of on every character", () => {
    const spec: NamingConventionSpec = {
      separator: " ",
      fields: [
        { attribute: "format", position: 1 },
        { attribute: "hook_type", position: 2 },
      ],
    };
    expect(parseCreativeName(spec, "BS ugc question", CATALOG)).toEqual({
      matched: true,
      attributes: { format: "ugc", hook_type: "question" },
    });
  });

  it("never reads one digit of a number as the value when the separator is whitespace", () => {
    const spec: NamingConventionSpec = { separator: " ", fields: [{ attribute: "hook_seconds", position: 0 }] };
    expect(parseCreativeName(spec, "15 ugc")).toEqual({ matched: true, attributes: { hook_seconds: "15" } });
    const tab: NamingConventionSpec = { separator: "\t", fields: [{ attribute: "hook_seconds", position: 0 }] };
    expect(parseCreativeName(tab, "15\tugc")).toEqual({ matched: true, attributes: { hook_seconds: "15" } });
  });

  it("keeps the spaces around a separator such as ' - '", () => {
    const spec: NamingConventionSpec = { separator: " - ", fields: [{ attribute: "format", position: 1 }] };
    expect(parseCreativeName(spec, "BS - ugc - x", CATALOG)).toEqual({ matched: true, attributes: { format: "ugc" } });
  });

  it("accepts any well formed value when no catalog is given", () => {
    const result = parseCreativeName(CONVENTION, "BS_UGC_question_9x16_3");
    expect(result.matched).toBe(true);
  });

  it("never matches a convention without fields or without a separator", () => {
    expect(parseCreativeName({ separator: "_", fields: [] }, "a_b", CATALOG).matched).toBe(false);
    expect(
      parseCreativeName({ separator: "", fields: [{ attribute: "format", position: 0 }] }, "ugc", CATALOG).matched,
    ).toBe(false);
  });

  it("reads a token that carries an Ad copy suffix such as ' (3)' as the bare value", () => {
    expect(parseCreativeName(CONVENTION, "BS_UGC_question_9x16 (3)_2 (12)", CATALOG)).toEqual({
      matched: true,
      attributes: { format: "ugc", hook_type: "question", aspect_ratio: "9x16", hook_seconds: "2" },
    });
  });

  it("rejects values longer than 64 characters", () => {
    const long = "a".repeat(65);
    expect(parseCreativeName(CONVENTION, `BS_${long}_question_9x16_3`)).toEqual({
      matched: false,
      reason: "VALUE_TOO_LONG",
      attribute: "format",
    });
  });
});

describe("aspectRatioFromName", () => {
  const ratios: AttributeCatalog = { aspect_ratio: ["9x16", "1x1", "4x5", "16x9"] };

  it.each([
    ["DRAMAX-JN_Film_WW_en_211026_9x16 (3)", "9x16"],
    ["Promo 16:9 final", "16x9"],
    ["VID_1X1_v2", "1x1"],
    ["export_1080x1920_hook", "9x16"],
    ["4x5", "4x5"],
  ])("reads %s as %s", (name, ratio) => {
    expect(aspectRatioFromName(name, ratios)).toBe(ratio);
  });

  it.each(["DRAMAX-JN_Film_WW_en_211026", "Promo_4x3", "version 2x", "1x0_test", "12345x16"])(
    "finds nothing in %s",
    (name) => {
      expect(aspectRatioFromName(name, ratios)).toBeNull();
    },
  );

  it("finds nothing when the catalog has no aspect_ratio values", () => {
    expect(aspectRatioFromName("ad_9x16", {})).toBeNull();
  });
});

describe("validateConvention", () => {
  it("accepts the sample convention", () => {
    expect(validateConvention(CONVENTION)).toEqual([]);
  });

  it.each([
    [{ separator: "", fields: [{ attribute: "format", position: 0 }] }, "SEPARATOR"],
    [{ separator: "_", fields: [] }, "NO_FIELDS"],
    [{ separator: "_", fields: [{ attribute: "color", position: 0 }] }, "UNKNOWN_ATTRIBUTE"],
    [{ separator: "_", fields: [{ attribute: "format", position: -1 }] }, "POSITION"],
    [{ separator: "_", fields: [{ attribute: "format", position: 1.5 }] }, "POSITION"],
    [
      {
        separator: "_",
        fields: [
          { attribute: "format", position: 0 },
          { attribute: "format", position: 1 },
        ],
      },
      "DUPLICATE_ATTRIBUTE",
    ],
    [
      {
        separator: "_",
        fields: [
          { attribute: "format", position: 0 },
          { attribute: "cta", position: 0 },
        ],
      },
      "DUPLICATE_POSITION",
    ],
  ] as [NamingConventionSpec, string][])("rejects %j with %s", (spec, code) => {
    expect(validateConvention(spec).map((issue) => issue.code)).toContain(code);
  });
});

describe("checkConvention", () => {
  it("returns the typed spec for a valid convention", () => {
    expect(checkConvention(CONVENTION)).toEqual({ ok: true, spec: CONVENTION });
  });

  it("returns the issues for an invalid one", () => {
    expect(checkConvention({ separator: "_", fields: [{ attribute: "color", position: 0 }] })).toEqual({
      ok: false,
      issues: [{ code: "UNKNOWN_ATTRIBUTE", field: 0 }],
    });
  });
});

describe("attribute constants", () => {
  it("lists the ten attributes of spec 7.7 and character", () => {
    expect(CREATIVE_ATTRIBUTES).toHaveLength(11);
    expect(isCreativeAttribute("hook_type")).toBe(true);
    expect(isCreativeAttribute("character")).toBe(true);
    expect(isCreativeAttribute("color")).toBe(false);
  });

  it("ranks manual above enrichment above naming above ai", () => {
    expect(sourcePriority("manual")).toBeLessThan(sourcePriority("enrichment"));
    expect(sourcePriority("enrichment")).toBeLessThan(sourcePriority("naming"));
    expect(sourcePriority("naming")).toBeLessThan(sourcePriority("ai"));
  });
});
