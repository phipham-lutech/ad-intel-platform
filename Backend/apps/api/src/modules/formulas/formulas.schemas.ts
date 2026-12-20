import { z } from "zod";

import { authErrors } from "../iam/auth/auth.errors";
import { parseBody } from "../iam/auth/auth.schemas";

export const WEIGHT_KEYS = ["rev", "acq", "conv", "ret", "stab", "trust"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

export const COUNT_THRESHOLD_KEYS = ["winner_min_days_android", "winner_min_days_ios", "winner_min_installs"] as const;
export const THRESHOLD_KEYS = [
  ...COUNT_THRESHOLD_KEYS,
  "winner_min_spend_usd",
  "min_coverage",
  "min_data_trust",
  "min_good_time_ratio",
  "good_score",
] as const;
export type ThresholdKey = (typeof THRESHOLD_KEYS)[number];

// Values the Evaluation uses for a key a stored Formula Version leaves out (spec 7.5).
export const THRESHOLD_DEFAULTS: Readonly<Record<ThresholdKey, string>> = {
  winner_min_days_android: "7",
  winner_min_days_ios: "10",
  winner_min_installs: "400",
  winner_min_spend_usd: "2500",
  min_coverage: "90",
  min_data_trust: "82",
  min_good_time_ratio: "68",
  good_score: "70",
};

const SCALE = 6;
const DECIMAL = new RegExp(`^(0|[1-9][0-9]*)(\\.[0-9]{1,${String(SCALE)}})?$`);
const MAX_DAYS = 365;
const MAX_COUNT = 1_000_000_000;
const WEIGHT_TOLERANCE_MICROS = 100n;

// A non-negative decimal string at fixed scale, so weights are summed exactly and never as floats.
function microsOf(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * 10n ** BigInt(SCALE) + BigInt(fraction.padEnd(SCALE, "0"));
}

const decimal = z.string().regex(DECIMAL);
const percent = decimal.refine((value) => microsOf(value) <= 100n * 10n ** BigInt(SCALE));
const days = z.number().int().min(1).max(MAX_DAYS);

const weightsSchema = z
  .strictObject({
    rev: decimal,
    acq: decimal,
    conv: decimal,
    ret: decimal,
    stab: decimal,
    trust: decimal,
  })
  .refine((weights) => {
    const total = WEIGHT_KEYS.reduce((sum, key) => sum + microsOf(weights[key]), 0n);
    const diff = total - 10n ** BigInt(SCALE);
    return (diff < 0n ? -diff : diff) < WEIGHT_TOLERANCE_MICROS;
  });

const thresholdsSchema = z.strictObject({
  winner_min_days_android: days,
  winner_min_days_ios: days,
  winner_min_installs: z.number().int().min(0).max(MAX_COUNT),
  winner_min_spend_usd: decimal,
  min_coverage: percent,
  min_data_trust: percent,
  min_good_time_ratio: percent,
  good_score: percent,
});

const formulaBodySchema = z.object({
  app_id: z.uuid().nullable(),
  os: z.enum(["android", "ios"]).nullable(),
  weights: weightsSchema,
  thresholds: thresholdsSchema,
});

export interface FormulaDraft {
  // Null for the default of an OS.
  readonly appId: string | null;
  readonly os: "android" | "ios";
  readonly weights: Readonly<Record<WeightKey, string>>;
  readonly thresholds: Readonly<Record<ThresholdKey, string>>;
}

// A Formula Version is for one App and OS, or for the default of one OS (app_id null). It is never for every OS: the
// Gate days and the Score differ by platform, so a body without an OS is refused instead of stored.
export function parseFormulaDraft(body: unknown): FormulaDraft {
  const parsed = parseBody(formulaBodySchema, body);
  if (parsed.os === null) throw authErrors.validation("os");
  const { thresholds } = parsed;
  return {
    appId: parsed.app_id,
    os: parsed.os,
    weights: parsed.weights,
    thresholds: {
      winner_min_days_android: String(thresholds.winner_min_days_android),
      winner_min_days_ios: String(thresholds.winner_min_days_ios),
      winner_min_installs: String(thresholds.winner_min_installs),
      winner_min_spend_usd: thresholds.winner_min_spend_usd,
      min_coverage: thresholds.min_coverage,
      min_data_trust: thresholds.min_data_trust,
      min_good_time_ratio: thresholds.min_good_time_ratio,
      good_score: thresholds.good_score,
    },
  };
}
