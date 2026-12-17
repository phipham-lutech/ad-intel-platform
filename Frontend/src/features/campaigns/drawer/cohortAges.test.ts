import { describe, expect, it } from "vitest";

import { dnAgeSpan } from "./cohortAges";

describe("dnAgeSpan", () => {
  it("names the single age every day was read at", () => {
    expect(dnAgeSpan([{ dn_age: "d7" }, { dn_age: "d7" }])).toBe("D7");
  });

  it("spans the youngest to the oldest age across days", () => {
    expect(dnAgeSpan([{ dn_age: "d1" }, { dn_age: "d30" }, { dn_age: "d7" }, { dn_age: null }])).toBe("D1–D30");
  });

  it("has no age when no day has one", () => {
    expect(dnAgeSpan([{ dn_age: null }])).toBeNull();
    expect(dnAgeSpan([])).toBeNull();
  });
});
