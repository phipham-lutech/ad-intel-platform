import type { FixtureEvaluation, GateFlags, GateInputs, Thresholds } from "./fixtures";
import type { commonV1 } from "@adintel/contracts";

const NEGATIVE_DAYS_FOR_FATIGUE = 3;

// Exact decimal compare through integers scaled by 10^6, so 0.1 - 0.12 never turns into float noise.
function micro(value: string): bigint {
  const [whole = "0", fraction = ""] = value.replace(/^-/, "").split(".");
  const scaled = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0").slice(0, 6));
  return value.startsWith("-") ? -scaled : scaled;
}

// `inputs.installs` is the figure G3 reads: Attributed Installs, or Click-through Installs when platform-only.
export function gateFlags(inputs: GateInputs, thresholds: Thresholds): GateFlags {
  return {
    g1_days: inputs.active_days >= thresholds.winner_min_days,
    g2_spend: micro(inputs.spend_usd) >= micro(thresholds.winner_min_spend_usd),
    g3_installs: inputs.installs >= thresholds.winner_min_installs,
    g4_trust:
      micro(inputs.coverage) >= micro(thresholds.min_coverage) &&
      micro(inputs.data_trust) >= micro(thresholds.min_data_trust) &&
      !inputs.has_pending,
    g5_stability: micro(inputs.good_time_ratio) >= micro(thresholds.min_good_time_ratio),
  };
}

// Consecutive negative Accelerations of ROAS D7 up to the last day, and whether Spend fell on any of those days.
export function fatigueSignal(daily: FixtureEvaluation["daily"]): { negativeDays: number; spendNeverFell: boolean } {
  const velocities = daily.slice(1).map((point, index) => micro(point.roasD7) - micro(daily[index]?.roasD7 ?? "0"));
  const accelerations = velocities.slice(1).map((velocity, index) => velocity - (velocities[index] ?? 0n));
  let negativeDays = 0;
  for (let index = accelerations.length - 1; index >= 0 && (accelerations[index] ?? 0n) < 0n; index -= 1) {
    negativeDays += 1;
  }
  const spends = daily.map((point) => micro(point.spendUsd));
  const window = spends.slice(-(negativeDays + 1));
  const spendNeverFell = window.every((spend, index) => index === 0 || spend >= (window[index - 1] ?? 0n));
  return { negativeDays, spendNeverFell };
}

export interface LabelInput {
  readonly previousLabel: commonV1.Label | null;
  readonly gates: GateFlags;
  readonly score: string | null;
  readonly goodScore: string;
  readonly peerSize: number;
  readonly peerGroupMinSize: number;
  readonly platformOnly: boolean;
  readonly negativeAccelerationDays: number;
  readonly spendNeverFell: boolean;
}

// Spec 7.5 order of rules, written independently of data-core so the eval set does not borrow its answers from the
// code it will later be used to judge. The fixtures pin it down: it must reproduce every hand-checked Label.
export function referenceLabel(input: LabelInput): commonV1.Label {
  if (input.peerSize < input.peerGroupMinSize || input.score === null) return "learning";
  const capped = (label: commonV1.Label): commonV1.Label =>
    input.platformOnly && label === "winner" ? "candidate" : label;
  const allGates = Object.values(input.gates).every(Boolean);
  const fatigued = input.negativeAccelerationDays >= NEGATIVE_DAYS_FOR_FATIGUE;
  if (input.previousLabel === "winner" && fatigued && input.spendNeverFell) return "fatigued";
  if (input.previousLabel === "fatigued") {
    if (allGates && !fatigued) return capped("winner");
    if (micro(input.score) < micro(input.goodScore)) return "underperform";
    return "fatigued";
  }
  if (!input.gates.g1_days || !input.gates.g2_spend || !input.gates.g3_installs) return "learning";
  if (allGates) return capped("winner");
  if (micro(input.score) >= micro(input.goodScore)) return "candidate";
  return "underperform";
}

export function labelOf(evaluation: FixtureEvaluation, gates: GateFlags): commonV1.Label {
  const signal = fatigueSignal(evaluation.daily);
  return referenceLabel({
    previousLabel: evaluation.previousLabel,
    gates,
    score: evaluation.score,
    goodScore: evaluation.thresholds.good_score,
    peerSize: evaluation.peerSize,
    peerGroupMinSize: evaluation.peerGroupMinSize,
    platformOnly: evaluation.platformOnly,
    negativeAccelerationDays: signal.negativeDays,
    spendNeverFell: signal.spendNeverFell,
  });
}
