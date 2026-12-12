import { describe, expect, it } from "vitest";

import { buildFormulaBody, DEFAULT_FORMULA_VALUES, validateFormula, weightSum } from "./formulaForm";

describe("formula form", () => {
  it("accepts the default weights and thresholds", () => {
    expect(validateFormula(DEFAULT_FORMULA_VALUES)).toEqual({});
    expect(weightSum(DEFAULT_FORMULA_VALUES)).toBe("1.00");
  });

  it("rejects weights that do not sum to 1 and reports the sum", () => {
    expect(validateFormula({ ...DEFAULT_FORMULA_VALUES, rev: "0.40" })).toEqual({ weightSum: "1.05" });
  });

  it("flags each invalid field", () => {
    const errors = validateFormula({
      ...DEFAULT_FORMULA_VALUES,
      acq: "abc",
      conv: "1.5",
      winner_min_installs: "0",
      min_coverage: "120",
      winner_min_spend_usd: "0",
    });
    expect(errors).toEqual({
      acq: "weightRange",
      conv: "weightRange",
      winner_min_installs: "integer",
      min_coverage: "percent",
      winner_min_spend_usd: "amount",
    });
  });

  it("builds a contract body with string decimals and numeric day and install thresholds", () => {
    const body = buildFormulaBody({ appId: null, os: "ios" }, { ...DEFAULT_FORMULA_VALUES, rev: " 0.35 " });
    expect(body.app_id).toBeNull();
    expect(body.os).toBe("ios");
    expect(body.weights.rev).toBe("0.35");
    expect(body.thresholds).toMatchObject({
      winner_min_days_android: 7,
      winner_min_installs: 400,
      winner_min_spend_usd: "2500",
      good_score: "70",
    });
  });
});
