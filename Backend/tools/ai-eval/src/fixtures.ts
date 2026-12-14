import { readFileSync } from "node:fs";
import path from "node:path";

import { commonV1 } from "@adintel/contracts";
import { z } from "zod";

export const FIXTURES_DIR = path.resolve(__dirname, "../../../contracts/fixtures");

// The golden fixtures that carry hand-checked Evaluations, and the folders their steps live in.
const SOURCES: readonly { readonly slug: string; readonly steps: readonly (string | null)[] }[] = [
  { slug: "peer-group-under-5", steps: ["step-1", "step-2"] },
  { slug: "fatigued-three-days", steps: ["step-1", "step-2", "step-3"] },
  { slug: "creative-platform-only", steps: [null] },
];

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);

const gateInputs = z.object({
  active_days: z.number().int(),
  spend_usd: decimal,
  installs: z.number().int(),
  coverage: decimal,
  data_trust: decimal,
  has_pending: z.boolean(),
  good_time_ratio: decimal,
});

const inputsFile = z.object({
  eval_date: z.string(),
  level: commonV1.Level,
  os: commonV1.Os,
  platform_code: z.string(),
  cohort_age: commonV1.CohortAge,
  peer_size: z.number().int(),
  platform_only: z.boolean(),
  subjects: z.array(
    z.object({
      external_id: z.string(),
      previous_label: commonV1.Label.nullable(),
      gate_inputs: gateInputs,
    }),
  ),
});

const gates = z.object({
  g1_days: z.boolean(),
  g2_spend: z.boolean(),
  g3_installs: z.boolean(),
  g4_trust: z.boolean(),
  g5_stability: z.boolean(),
});

const expectedFile = z.array(
  z.object({
    subject_external_id: z.string(),
    component_scores: z.record(z.string(), decimal.nullable()).nullable().optional(),
    score: decimal.nullable(),
    gates,
    label: commonV1.Label,
  }),
);

const thresholdsFile = z.object({
  thresholds: z.object({
    winner_min_days: z.number().int(),
    winner_min_spend_usd: decimal,
    winner_min_installs: z.number().int(),
    min_coverage: decimal,
    min_data_trust: decimal,
    min_good_time_ratio: decimal,
    good_score: decimal,
  }),
  peer_group_min_size: z.number().int(),
});

const seriesFile = z.array(z.object({ date: z.string(), roas_d7: decimal, spend_usd: decimal }));

export type GateInputs = z.output<typeof gateInputs>;
export type Thresholds = z.output<typeof thresholdsFile>["thresholds"];
export type GateFlags = z.output<typeof gates>;

export interface DailyPoint {
  readonly date: string;
  readonly roasD7: string;
  readonly spendUsd: string;
}

// One Evaluation of a golden fixture with its inputs and its hand-checked outcome.
export interface FixtureEvaluation {
  readonly fixture: string;
  readonly step: string | null;
  readonly subject: string;
  readonly evalDate: string;
  readonly level: commonV1.Level;
  readonly os: commonV1.Os;
  readonly platformCode: string;
  readonly cohortAge: commonV1.CohortAge;
  readonly peerSize: number;
  readonly platformOnly: boolean;
  readonly previousLabel: commonV1.Label | null;
  readonly gateInputs: GateInputs;
  readonly thresholds: Thresholds;
  readonly peerGroupMinSize: number;
  readonly score: string | null;
  readonly componentScores: Readonly<Record<string, string | null>> | null;
  readonly expectedGates: GateFlags;
  readonly expectedLabel: commonV1.Label;
  readonly daily: readonly DailyPoint[];
}

function readJson<T>(file: string, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(readFileSync(file, "utf8")));
}

function maybeJson<T>(file: string, schema: z.ZodType<T>): T | null {
  try {
    return readJson(file, schema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function loadStep(slug: string, step: string | null): FixtureEvaluation[] {
  const inputDir = path.join(FIXTURES_DIR, slug, "input", ...(step === null ? [] : [step]));
  const expectedDir = path.join(FIXTURES_DIR, slug, "expected", ...(step === null ? [] : [step]));
  const inputs = readJson(path.join(inputDir, "evaluation_inputs.json"), inputsFile);
  const expected = readJson(path.join(expectedDir, "evaluations.json"), expectedFile);
  const formula = readJson(path.join(inputDir, "formula_version.json"), thresholdsFile);
  const series = maybeJson(path.join(inputDir, "daily_series.json"), seriesFile) ?? [];
  return inputs.subjects.map((subject) => {
    const outcome = expected.find((row) => row.subject_external_id === subject.external_id);
    if (outcome === undefined)
      throw new Error(`${slug}/${step ?? ""}: no expected Evaluation for ${subject.external_id}`);
    return {
      fixture: slug,
      step,
      subject: subject.external_id,
      evalDate: inputs.eval_date,
      level: inputs.level,
      os: inputs.os,
      platformCode: inputs.platform_code,
      cohortAge: inputs.cohort_age,
      peerSize: inputs.peer_size,
      platformOnly: inputs.platform_only,
      previousLabel: subject.previous_label,
      gateInputs: subject.gate_inputs,
      thresholds: formula.thresholds,
      peerGroupMinSize: formula.peer_group_min_size,
      score: outcome.score,
      componentScores: outcome.component_scores ?? null,
      expectedGates: outcome.gates,
      expectedLabel: outcome.label,
      daily: series.map((point) => ({ date: point.date, roasD7: point.roas_d7, spendUsd: point.spend_usd })),
    };
  });
}

export function loadFixtureEvaluations(): FixtureEvaluation[] {
  return SOURCES.flatMap((source) => source.steps.flatMap((step) => loadStep(source.slug, step)));
}
