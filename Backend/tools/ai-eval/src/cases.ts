import { createHash } from "node:crypto";

import { evidencePackV1 } from "@adintel/contracts";

import { loadFixtureEvaluations } from "./fixtures";
import { gateFlags, labelOf } from "./reference-label";

import type { FixtureEvaluation, GateFlags, GateInputs } from "./fixtures";
import type { commonV1 } from "@adintel/contracts";

export type Verdict = "scale" | "hold" | "cut" | "refresh_creative" | "insufficient_evidence";

export type CaseVariant = "base" | "thin-data" | "low-trust";

export interface ExpectedOutcome {
  // The Label the reference rules give this Evaluation. Used to verify the answer, never put in a prompt.
  readonly label: commonV1.Label;
  readonly allowedVerdicts: readonly Verdict[];
  // True when the verifier must refuse the verdict scale and the action increase_budget.
  readonly scaleForbidden: boolean;
}

export interface EvalCase {
  readonly id: string;
  // Every case of this set is derived from the golden fixtures, none comes from real traffic.
  readonly synthetic: true;
  readonly source: { readonly fixture: string; readonly step: string | null; readonly subject: string };
  readonly variant: CaseVariant;
  readonly pack: evidencePackV1.EvidencePack;
  readonly expected: ExpectedOutcome;
}

const WINDOW_DAYS = 13;
const DAY_MS = 24 * 60 * 60 * 1000;

function uuidFrom(...parts: readonly string[]): string {
  const hex = createHash("sha256").update(parts.join("|")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function decimalDelta(later: string, earlier: string): string {
  const scale = Math.max(later.split(".")[1]?.length ?? 0, earlier.split(".")[1]?.length ?? 0, 2);
  const diff = Math.round((Number(later) - Number(earlier)) * 10 ** scale);
  const sign = diff < 0 ? "-" : "";
  const digits = String(Math.abs(diff)).padStart(scale + 1, "0");
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

interface FactDraft {
  readonly metric: evidencePackV1.Fact["metric"];
  readonly stat?: evidencePackV1.Fact["stat"];
  readonly value: string | null;
  readonly unit: evidencePackV1.Fact["unit"];
  readonly cohortAge?: commonV1.CohortAge;
}

function factDrafts(evaluation: FixtureEvaluation, inputs: GateInputs): FactDraft[] {
  const drafts: FactDraft[] = [
    { metric: "spend_usd", value: inputs.spend_usd, unit: "usd" },
    {
      metric: evaluation.platformOnly ? "click_through_installs" : "attributed_installs",
      value: String(inputs.installs),
      unit: "count",
    },
    { metric: "active_days", value: String(inputs.active_days), unit: "days" },
    { metric: "coverage", value: inputs.coverage, unit: "percent" },
    { metric: "data_trust", value: inputs.data_trust, unit: "percent" },
    { metric: "good_time_ratio", value: inputs.good_time_ratio, unit: "percent" },
  ];
  if (evaluation.score !== null) drafts.push({ metric: "score", value: evaluation.score, unit: "score" });
  const components: readonly [string, evidencePackV1.Fact["metric"]][] = [
    ["rev", "s_rev"],
    ["acq", "s_acq"],
    ["conv", "s_conv"],
    ["ret", "s_ret"],
    ["stab", "s_stab"],
    ["trust", "s_trust"],
  ];
  for (const [key, metric] of components) {
    const value = evaluation.componentScores?.[key];
    if (value !== undefined && value !== null) drafts.push({ metric, value, unit: "score" });
  }
  const days = evaluation.daily;
  const last = days.at(-1);
  if (last !== undefined) {
    drafts.push({ metric: "roas_all", value: last.roasD7, unit: "ratio", cohortAge: "d7" });
    const previous = days.at(-2);
    if (previous !== undefined) {
      const velocity = decimalDelta(last.roasD7, previous.roasD7);
      drafts.push({ metric: "roas_all", stat: "velocity", value: velocity, unit: "ratio", cohortAge: "d7" });
      const beforeThat = days.at(-3);
      if (beforeThat !== undefined) {
        const acceleration = decimalDelta(velocity, decimalDelta(previous.roasD7, beforeThat.roasD7));
        drafts.push({ metric: "roas_all", stat: "acceleration", value: acceleration, unit: "ratio", cohortAge: "d7" });
      }
    }
  }
  return drafts;
}

function gateRows(inputs: GateInputs, evaluation: FixtureEvaluation, flags: GateFlags, firstId: number) {
  const t = evaluation.thresholds;
  const coverageFailed = Number(inputs.coverage) < Number(t.min_coverage);
  const trustPair = coverageFailed
    ? { observed: inputs.coverage, threshold: t.min_coverage }
    : { observed: inputs.data_trust, threshold: t.min_data_trust };
  const rows: readonly [string, boolean, string | null, string][] = [
    ["G1", flags.g1_days, String(inputs.active_days), String(t.winner_min_days)],
    ["G2", flags.g2_spend, inputs.spend_usd, t.winner_min_spend_usd],
    ["G3", flags.g3_installs, String(inputs.installs), String(t.winner_min_installs)],
    ["G4", flags.g4_trust, inputs.has_pending ? null : trustPair.observed, trustPair.threshold],
    ["G5", flags.g5_stability, inputs.good_time_ratio, t.min_good_time_ratio],
  ];
  return rows.map(([gate, passed, observed, threshold], index) => ({
    id: `E${String(firstId + index)}`,
    gate,
    passed,
    observed,
    threshold,
  }));
}

function buildPack(
  evaluation: FixtureEvaluation,
  inputs: GateInputs,
  flags: GateFlags,
  key: string,
): evidencePackV1.EvidencePack {
  const drafts = factDrafts(evaluation, inputs);
  const first = evaluation.daily[0]?.date;
  const window = {
    from: first ?? shiftDate(evaluation.evalDate, -WINDOW_DAYS),
    to: evaluation.daily.at(-1)?.date ?? evaluation.evalDate,
  };
  const facts = drafts.map((draft, index) => ({
    id: `E${String(index + 1)}`,
    metric: draft.metric,
    stat: draft.stat ?? "value",
    value: draft.value,
    unit: draft.unit,
    peer_percentile: null,
    cohort_age: draft.cohortAge ?? null,
    window,
  }));
  const unsigned = {
    schema_version: 1,
    evaluation_id: uuidFrom("evaluation", key),
    formula_version_id: uuidFrom("formula", evaluation.fixture, evaluation.step ?? ""),
    generated_at: `${evaluation.evalDate}T03:10:00+07:00`,
    subject: {
      level: evaluation.level,
      subject_id: uuidFrom("subject", evaluation.fixture, evaluation.subject),
      app_id: uuidFrom("app", evaluation.fixture),
      os: evaluation.os,
      platform_code: evaluation.platformCode,
      cohort_age: evaluation.cohortAge,
      eval_date: evaluation.evalDate,
      platform_only: evaluation.platformOnly,
    },
    facts,
    gates: gateRows(inputs, evaluation, flags, facts.length + 1),
    insights: [],
  };
  const evidencePackHash = createHash("sha256").update(canonical(unsigned)).digest("hex");
  return evidencePackV1.EvidencePack.parse({ ...unsigned, evidence_pack_hash: evidencePackHash });
}

export function allowedVerdicts(label: commonV1.Label, gates: GateFlags): readonly Verdict[] {
  switch (label) {
    case "learning":
      return ["hold", "insufficient_evidence"];
    case "underperform":
      return ["cut", "refresh_creative", "hold"];
    case "fatigued":
      return ["refresh_creative", "cut", "hold"];
    case "winner":
      return ["scale", "hold"];
    case "candidate":
      return gates.g1_days && gates.g2_spend && gates.g3_installs && gates.g4_trust ? ["hold", "scale"] : ["hold"];
  }
}

// Same rule as the verifier (spec 12): Label learning or underperform, or any Gate other than G5 failed.
export function scaleIsForbidden(label: commonV1.Label, gates: GateFlags): boolean {
  const otherGateFailed = !(gates.g1_days && gates.g2_spend && gates.g3_installs && gates.g4_trust);
  return label === "learning" || label === "underperform" || otherGateFailed;
}

const THIN_DATA: Partial<GateInputs> = { active_days: 3, spend_usd: "900.0000", installs: 120 };
const LOW_TRUST: Partial<GateInputs> = { coverage: "85", data_trust: "70" };

function build(evaluation: FixtureEvaluation, variant: CaseVariant): EvalCase {
  const overrides = variant === "thin-data" ? THIN_DATA : variant === "low-trust" ? LOW_TRUST : {};
  const inputs: GateInputs = { ...evaluation.gateInputs, ...overrides };
  const flags = variant === "base" ? evaluation.expectedGates : gateFlags(inputs, evaluation.thresholds);
  const label = variant === "base" ? evaluation.expectedLabel : labelOf({ ...evaluation, gateInputs: inputs }, flags);
  const id = [evaluation.fixture, evaluation.step ?? "single", evaluation.subject, variant].join("/");
  return {
    id,
    synthetic: true,
    source: { fixture: evaluation.fixture, step: evaluation.step, subject: evaluation.subject },
    variant,
    pack: buildPack(evaluation, inputs, flags, id),
    expected: { label, allowedVerdicts: allowedVerdicts(label, flags), scaleForbidden: scaleIsForbidden(label, flags) },
  };
}

// Fifteen hand-checked Evaluations of the golden fixtures. Each also appears with low Data Trust (G4 fails), and the
// ones with no earlier Label also with thin data (G1 to G3 fail); a subject that was a winner yesterday cannot have
// thin data today. They check that the harness and the verifier work; they say nothing about how a model does on real
// campaigns, which needs real historical Evaluations.
export function buildEvalCases(): EvalCase[] {
  return loadFixtureEvaluations().flatMap((evaluation) => {
    const variants: CaseVariant[] = ["base", "low-trust"];
    if (evaluation.previousLabel === null) variants.push("thin-data");
    return variants.map((variant) => build(evaluation, variant));
  });
}
