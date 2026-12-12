import { describe, expect, it } from "vitest";

import { metricValue, toGateResults, toScore } from "./adapters";

describe("metricValue", () => {
  it("turns a pending metric into null whatever its value says", () => {
    expect(metricValue({ pending: true, value: null })).toBeNull();
    expect(metricValue({ pending: true, value: "1.2345" })).toBeNull();
  });

  it("keeps a confirmed zero as a string so it never collapses into Pending", () => {
    expect(metricValue({ pending: false, value: "0.0000" })).toBe("0.0000");
    expect(metricValue({ pending: false, value: "0" })).toBe("0");
  });

  it("treats a missing value as pending", () => {
    expect(metricValue({ pending: false, value: null })).toBeNull();
  });
});

describe("toScore", () => {
  it("parses the decimal string and keeps a missing score as null", () => {
    expect(toScore("74.20")).toBe(74.2);
    expect(toScore("0.00")).toBe(0);
    expect(toScore(null)).toBeNull();
  });
});

describe("toGateResults", () => {
  it("maps contract gate ids and the passed flag to the component gate model", () => {
    const results = toGateResults([
      { gate: "g1_days", passed: true, observed: "38", threshold: "7" },
      { gate: "g2_spend", passed: false, observed: "840.1000", threshold: "2500" },
      { gate: "g3_installs", passed: false, observed: null, threshold: "400" },
      { gate: "g4_trust", passed: true, observed: "96", threshold: "82" },
      { gate: "g5_stability", passed: false, observed: "52", threshold: "68" },
    ]);
    expect(results.map((gate) => [gate.key, gate.status])).toEqual([
      ["days", "pass"],
      ["spend", "fail"],
      ["installs", "na"],
      ["trust", "pass"],
      ["stability", "fail"],
    ]);
    expect(results[1]).toEqual({ key: "spend", status: "fail", actual: "840.1000", threshold: "2500" });
    expect(results[2]).toEqual({ key: "installs", status: "na", threshold: "400" });
  });
});
