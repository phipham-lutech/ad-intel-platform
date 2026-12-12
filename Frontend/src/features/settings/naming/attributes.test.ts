import { describe, expect, it } from "vitest";

import { exampleName, hasNamingErrors, toFields, validateNaming } from "./attributes";

const row = (key: number, attribute: string, position: string) => ({ key, attribute, position });

describe("naming form", () => {
  it("requires a separator and at least one field", () => {
    expect(validateNaming("", [])).toEqual({ separator: true, noFields: true, rows: {} });
  });

  it("flags duplicate attributes, duplicate positions and non-integer positions", () => {
    const errors = validateNaming("_", [
      row(0, "concept", "1"),
      row(1, "concept", "2"),
      row(2, "cta", "1"),
      row(3, "format", "-1"),
    ]);
    expect(errors.rows).toEqual({ 1: "duplicateAttribute", 2: "duplicatePosition", 3: "position" });
    expect(hasNamingErrors(errors)).toBe(true);
  });

  it("accepts a valid layout and returns fields ordered by position", () => {
    const rows = [row(0, "concept", "2"), row(1, "format", "1")];
    expect(hasNamingErrors(validateNaming("_", rows))).toBe(false);
    expect(toFields(rows)).toEqual([
      { attribute: "format", position: 1 },
      { attribute: "concept", position: 2 },
    ]);
  });

  it("renders an example name with wildcards for gaps", () => {
    expect(exampleName("_", [row(0, "format", "1"), row(1, "concept", "3")])).toBe("*_format_*_concept");
    expect(exampleName("_", [])).toBe("");
  });
});
