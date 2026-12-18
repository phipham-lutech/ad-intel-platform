import { describe, expect, it } from "vitest";

import {
  ATTRIBUTE_NAMES,
  buildAttributeRows,
  buildAttributeUpdate,
  formatMoment,
  isClearedValue,
  isTrusted,
  validateAttributeValue,
  valueSuggestionsFor,
} from "./attributes";

import type { Schemas } from "../../api/client";

const value = (
  attribute: string,
  source: Schemas["AttributeSource"],
  confidence: string,
  v = "x",
): Schemas["AttributeValue"] => ({ attribute, source, confidence, value: v });

describe("isTrusted", () => {
  it("trusts manual values at any confidence", () => {
    expect(isTrusted(value("cta", "manual", "0.100"))).toBe(true);
  });

  it("trusts other sources only from 0.9 upward", () => {
    expect(isTrusted(value("cta", "ai", "0.899"))).toBe(false);
    expect(isTrusted(value("cta", "ai", "0.900"))).toBe(true);
    expect(isTrusted(value("cta", "naming", "0.950"))).toBe(true);
  });
});

describe("buildAttributeRows", () => {
  it("returns one row per known attribute in catalog order, with missing ones empty", () => {
    const rows = buildAttributeRows([
      value("cta", "ai", "0.95", "install_now"),
      value("format", "naming", "0.99", "ugc"),
    ]);
    expect(rows.map((row) => row.name)).toEqual([...ATTRIBUTE_NAMES]);
    expect(rows.find((row) => row.name === "format")?.current?.value).toBe("ugc");
    expect(rows.find((row) => row.name === "concept")?.current).toBeNull();
  });

  it("keeps unknown attributes after the known ones", () => {
    const rows = buildAttributeRows([value("custom_axis", "manual", "1.000", "a")]);
    expect(rows.at(-1)?.name).toBe("custom_axis");
    expect(rows).toHaveLength(ATTRIBUTE_NAMES.length + 1);
  });

  it("picks the highest-priority source when several exist for one attribute", () => {
    const rows = buildAttributeRows([
      value("hook_type", "ai", "0.99", "question"),
      value("hook_type", "manual", "1.000", "shock"),
      value("hook_type", "naming", "0.95", "story"),
    ]);
    expect(rows.find((row) => row.name === "hook_type")?.current).toMatchObject({ source: "manual", value: "shock" });
  });
});

describe("validateAttributeValue", () => {
  it("accepts empty (unchanged) and plain tokens", () => {
    expect(validateAttributeValue("cta", "")).toBeNull();
    expect(validateAttributeValue("cta", "install_now")).toBeNull();
  });

  it("requires a non-negative number for hook_seconds", () => {
    expect(validateAttributeValue("hook_seconds", "3")).toBeNull();
    expect(validateAttributeValue("hook_seconds", "2.5")).toBeNull();
    expect(validateAttributeValue("hook_seconds", "abc")).toBe("number");
    expect(validateAttributeValue("hook_seconds", "-1")).toBe("number");
  });

  it("rejects values longer than 64 characters", () => {
    expect(validateAttributeValue("concept", "a".repeat(65))).toBe("length");
  });
});

describe("buildAttributeUpdate", () => {
  it("sends only attributes whose trimmed draft differs from the current value", () => {
    const rows = buildAttributeRows([
      value("cta", "ai", "0.95", "install_now"),
      value("format", "naming", "0.99", "ugc"),
    ]);
    const update = buildAttributeUpdate(rows, {
      cta: "install_now",
      format: " ugc ",
      concept: " ",
      hook_type: "question",
    });
    expect(update).toEqual([{ attribute: "hook_type", value: "question" }]);
  });

  it("treats a changed value as an update", () => {
    const rows = buildAttributeRows([value("cta", "ai", "0.95", "install_now")]);
    expect(buildAttributeUpdate(rows, { cta: "play_now" })).toEqual([{ attribute: "cta", value: "play_now" }]);
  });

  it("sends an unchanged non-manual value when the operator confirms it", () => {
    const rows = buildAttributeRows([
      value("cta", "ai", "0.50", "install_now"),
      value("format", "manual", "1.000", "ugc"),
    ]);
    const drafts = { cta: "install_now", format: "ugc" };
    expect(buildAttributeUpdate(rows, drafts)).toEqual([]);
    expect(buildAttributeUpdate(rows, drafts, new Set(["cta", "format"]))).toEqual([
      { attribute: "cta", value: "install_now" },
    ]);
  });

  it("ignores a confirmation for an attribute without a value", () => {
    const rows = buildAttributeRows([]);
    expect(buildAttributeUpdate(rows, { cta: "" }, new Set(["cta"]))).toEqual([]);
  });
});

describe("valueSuggestionsFor", () => {
  it("merges the catalog suggestions with free-form values seen in the loaded rows", () => {
    const seen = [[value("hook_type", "manual", "1.000", "unboxing"), value("cta", "naming", "0.950", "play_now")]];
    const out = valueSuggestionsFor("hook_type", seen);
    expect(out).toContain("question");
    expect(out).toContain("unboxing");
    expect(out).not.toContain("play_now");
  });

  it("uses only loaded values for attributes outside the catalog", () => {
    expect(valueSuggestionsFor("theme", [[value("theme", "ai", "0.500", "halloween")]])).toEqual(["halloween"]);
  });
});

describe("isClearedValue", () => {
  it("is true only when an existing value is emptied", () => {
    const row = buildAttributeRows([value("cta", "naming", "0.950", "play_now")]).find((item) => item.name === "cta");
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(isClearedValue(row, "  ")).toBe(true);
    expect(isClearedValue(row, "x")).toBe(false);
    expect(isClearedValue({ name: "proof", current: null }, "")).toBe(false);
  });
});

describe("formatMoment", () => {
  it.each([
    [0, "00:00.0"],
    [400, "00:00.4"],
    [27_049, "00:27.0"],
    [61_500, "01:01.5"],
  ])("writes %i ms as %s", (atMs, text) => {
    expect(formatMoment(atMs)).toBe(text);
  });
});
