import { campaignIdOf, findCampaign } from "./detail";

import type { Schemas } from "../../../api/client";

type Recommendation = Schemas["Recommendation"];

const VERDICT_BY_LABEL: Record<Schemas["Label"], Schemas["Verdict"]> = {
  winner: "scale",
  candidate: "hold",
  learning: "insufficient_evidence",
  fatigued: "refresh_creative",
  underperform: "cut",
};

const ACTION_BY_VERDICT: Record<Schemas["Verdict"], string> = {
  scale: "increase_budget_20",
  hold: "hold",
  cut: "pause",
  refresh_creative: "refresh_creative",
  insufficient_evidence: "hold",
};

const store = new Map<string, Recommendation>();
let sequence = 0;

export const resetRecommendations = (): void => {
  store.clear();
  sequence = 0;
};

const percent = (value: string | null): string => (value === null ? "—" : `${(Number(value) * 100).toFixed(1)}%`);

export const createRecommendation = (evaluationId: string): Recommendation | null => {
  const row = findCampaign(campaignIdOf(evaluationId));
  if (row?.label == null) return null;
  const verdict = VERDICT_BY_LABEL[row.label];
  sequence += 1;
  const recommendation: Recommendation = {
    id: `a1c00000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    evaluation_id: evaluationId,
    verdict,
    verifier_result: "passed",
    claims: [
      {
        text_vi: `ROAS D7 đạt ${percent(row.roas_d7.value)}, percentile 84 trong Peer Group 23.`,
        evidence_ids: ["E2"],
      },
      { text_vi: `Spend ${Number(row.spend).toFixed(2)} USD vượt ngưỡng G2.`, evidence_ids: ["E4"] },
    ],
    counter_evidence: [{ text_vi: "Acceleration ROAS D7 âm trong 2 ngày gần nhất.", evidence_ids: ["E11"] }],
    actions: [{ action: ACTION_BY_VERDICT[verdict], evidence_ids: ["E2"] }],
    status: "shown",
    decided_by: null,
    created_at: "2026-12-13T09:15:00+07:00",
  };
  store.set(recommendation.id, recommendation);
  return recommendation;
};

export const decideRecommendation = (
  id: string,
  status: Schemas["RecommendationDecisionStatus"],
): Recommendation | null => {
  const current = store.get(id);
  if (current === undefined) return null;
  const next: Recommendation = { ...current, status };
  store.set(id, next);
  return next;
};
