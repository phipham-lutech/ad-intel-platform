import type { Schemas } from "../../../api/client";

export const WEIGHT_KEYS = ["rev", "acq", "conv", "ret", "stab", "trust"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

export const THRESHOLD_KEYS = [
  "winner_min_days_android",
  "winner_min_days_ios",
  "winner_min_spend_usd",
  "winner_min_installs",
  "min_coverage",
  "min_data_trust",
  "min_good_time_ratio",
  "good_score",
] as const;
export type ThresholdKey = (typeof THRESHOLD_KEYS)[number];

export type FormulaFormValues = Record<WeightKey | ThresholdKey, string>;
export type FormulaFormErrors = Partial<
  Record<WeightKey | ThresholdKey, "weightRange" | "integer" | "percent" | "amount">
> & {
  weightSum?: string;
};

const INTEGER_KEYS: readonly ThresholdKey[] = ["winner_min_days_android", "winner_min_days_ios", "winner_min_installs"];
const PERCENT_KEYS: readonly ThresholdKey[] = ["min_coverage", "min_data_trust", "min_good_time_ratio", "good_score"];
const DECIMAL = /^\d+(\.\d+)?$/;
const SCALE = 10_000;

export const DEFAULT_FORMULA_VALUES: FormulaFormValues = {
  rev: "0.35",
  acq: "0.20",
  conv: "0.15",
  ret: "0.10",
  stab: "0.10",
  trust: "0.10",
  winner_min_days_android: "7",
  winner_min_days_ios: "10",
  winner_min_spend_usd: "2500",
  winner_min_installs: "400",
  min_coverage: "90",
  min_data_trust: "82",
  min_good_time_ratio: "68",
  good_score: "70",
};

export const valuesFromVersion = (version: Schemas["FormulaVersion"]): FormulaFormValues =>
  ({
    ...version.weights,
    ...Object.fromEntries(Object.entries(version.thresholds).map(([key, value]) => [key, String(value)])),
  }) as FormulaFormValues;

export const weightSum = (values: FormulaFormValues): string => {
  const total = WEIGHT_KEYS.reduce((sum, key) => {
    const raw = values[key].trim();
    return sum + (DECIMAL.test(raw) ? Math.round(Number(raw) * SCALE) : 0);
  }, 0);
  return (total / SCALE).toFixed(2);
};

export const validateFormula = (values: FormulaFormValues): FormulaFormErrors => {
  const errors: FormulaFormErrors = {};
  for (const key of WEIGHT_KEYS) {
    const raw = values[key].trim();
    if (!DECIMAL.test(raw) || Number(raw) > 1) errors[key] = "weightRange";
  }
  if (WEIGHT_KEYS.every((key) => errors[key] === undefined)) {
    const total = WEIGHT_KEYS.reduce((sum, key) => sum + Math.round(Number(values[key].trim()) * SCALE), 0);
    if (total !== SCALE) errors.weightSum = weightSum(values);
  }
  for (const key of THRESHOLD_KEYS) {
    const raw = values[key].trim();
    if (INTEGER_KEYS.includes(key)) {
      if (!/^\d+$/.test(raw) || Number(raw) < 1) errors[key] = "integer";
    } else if (PERCENT_KEYS.includes(key)) {
      if (!DECIMAL.test(raw) || Number(raw) > 100) errors[key] = "percent";
    } else if (!DECIMAL.test(raw) || Number(raw) <= 0) {
      errors[key] = "amount";
    }
  }
  return errors;
};

export const buildFormulaBody = (
  scope: { appId: string | null; os: Schemas["Os"] | null },
  values: FormulaFormValues,
): Schemas["FormulaVersionInput"] => {
  const text = (key: WeightKey | ThresholdKey): string => values[key].trim();
  return {
    app_id: scope.appId,
    os: scope.os,
    weights: {
      rev: text("rev"),
      acq: text("acq"),
      conv: text("conv"),
      ret: text("ret"),
      stab: text("stab"),
      trust: text("trust"),
    },
    thresholds: {
      winner_min_days_android: Number(text("winner_min_days_android")),
      winner_min_days_ios: Number(text("winner_min_days_ios")),
      winner_min_spend_usd: text("winner_min_spend_usd"),
      winner_min_installs: Number(text("winner_min_installs")),
      min_coverage: text("min_coverage"),
      min_data_trust: text("min_data_trust"),
      min_good_time_ratio: text("min_good_time_ratio"),
      good_score: text("good_score"),
    },
  };
};
