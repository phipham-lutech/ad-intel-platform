import type { Schemas } from "../api/client";
import type { GateResult } from "../components/GateChecklist";

type ContractGateResult = Schemas["GateResult"];

export const metricValue = (metric: Schemas["Metric"]): string | null => (metric.pending ? null : metric.value);

export const toScore = (score: string | null): number | null => (score === null ? null : Number(score));

const GATE_KEYS: Record<Schemas["Gate"], GateResult["key"]> = {
  g1_days: "days",
  g2_spend: "spend",
  g3_installs: "installs",
  g4_trust: "trust",
  g5_stability: "stability",
};

export const toGateResults = (gates: readonly ContractGateResult[]): GateResult[] =>
  gates.map((gate) => ({
    key: GATE_KEYS[gate.gate],
    status: gate.passed ? "pass" : gate.observed === null ? "na" : "fail",
    ...(gate.observed === null ? {} : { actual: gate.observed }),
    ...(gate.threshold === null ? {} : { threshold: gate.threshold }),
  }));
