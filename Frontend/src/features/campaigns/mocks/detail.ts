import { CAMPAIGNS } from "../../../app/mocks/fixtures";

import type { Schemas } from "../../../api/client";

type Row = Schemas["CampaignRow"];
type Age = Schemas["CohortAge"];

const AGES: readonly (readonly [Age, number, number])[] = [
  ["d0", 0, 0.19],
  ["d1", 1, 0.36],
  ["d3", 3, 0.61],
  ["d7", 7, 1],
  ["d14", 14, 1.35],
  ["d30", 30, 1.95],
];

const COMPONENT_WEIGHTS: readonly (readonly [Schemas["ScoreComponentKey"], string, number])[] = [
  ["rev", "0.35", 84],
  ["acq", "0.20", 71],
  ["conv", "0.15", 77],
  ["ret", "0.10", 62],
  ["stab", "0.10", 80],
  ["trust", "0.10", 90],
];

const VELOCITY = [
  0.012, 0.008, 0.016, -0.004, 0.009, 0.011, 0.003, -0.002, 0.006, 0.004, -0.006, -0.003, 0.002, -0.004,
];

const metric = (value: number | null, digits = 4): Schemas["Metric"] =>
  value === null ? { pending: true, value: null } : { pending: false, value: value.toFixed(digits) };

const activeDays = (row: Row): number => Number(row.gates[0]?.observed ?? 0);

const dayBefore = (offset: number): string => new Date(Date.UTC(2026, 11, 12 - offset)).toISOString().slice(0, 10);

const buildCohort = (row: Row): Schemas["CohortPoint"][] => {
  const d7 = row.roas_d7.pending || row.roas_d7.value === null ? null : Number(row.roas_d7.value);
  const days = activeDays(row);
  return AGES.map(([age, minDays, factor]) => ({
    age,
    roas: metric(d7 === null || days < minDays ? null : d7 * factor),
    ltv: metric(d7 === null || days < minDays ? null : d7 * factor * 1.1),
  }));
};

const buildVelocity = (row: Row): Schemas["VelocityPoint"][] => {
  if (row.roas_d7.pending) return [];
  const base = Number(row.roas_d7.value);
  return VELOCITY.map((velocity, index) => ({
    date: dayBefore(VELOCITY.length - 1 - index),
    metric: "roas_d7",
    value: metric(base + velocity * (index - 7)),
    velocity: velocity.toFixed(4),
    acceleration: index === 0 ? null : (velocity - (VELOCITY[index - 1] ?? 0)).toFixed(4),
  }));
};

export const evaluationIdOf = (row: Row): string => row.id.replace("5e9d0c00", "e7a10000");

export const campaignIdOf = (evaluationId: string): string => evaluationId.replace("e7a10000", "5e9d0c00");

const buildEvaluation = (row: Row): Schemas["EvaluationSummary"] | null => {
  if (row.label === null || row.score === null) return null;
  return {
    id: evaluationIdOf(row),
    cohort_age: "d7",
    data_trust: row.gates[3]?.observed ?? "0",
    eval_date: "2026-12-12",
    formula_version_id: "f0000000-0000-4000-8000-000000000003",
    gates: row.gates,
    label: row.label,
    opportunity: row.opportunity,
    os: row.os,
    peer_size: 23,
    platform: row.platform,
    platform_only: row.platform_only,
    score: row.score,
    score_breakdown: COMPONENT_WEIGHTS.map(([component, weight, percentile]) => ({
      component,
      weight,
      percentile: percentile.toFixed(1),
    })),
  };
};

interface CreativeSeed {
  name: string;
  spend: string;
  hook: number | null;
  label: Schemas["Label"];
  platformOnly: boolean;
}

const CREATIVE_SEEDS: CreativeSeed[] = [
  { name: "UGC hook question 9x16 v2", spend: "1840.2000", hook: 0.31, label: "winner", platformOnly: false },
  { name: "ASMR satisfying loop 15s", spend: "1210.0000", hook: 0.24, label: "candidate", platformOnly: false },
  { name: "Fail hook montage v1", spend: "640.8000", hook: null, label: "learning", platformOnly: true },
];

const CREATIVES: Schemas["CreativeRow"][] = CREATIVE_SEEDS.map((seed, index) => ({
  id: `c4ea0000-0000-4000-8000-00000000000${String(index + 1)}`,
  display_name: seed.name,
  spend: seed.spend,
  hook_rate: metric(seed.hook),
  ipm: metric(null),
  impressions: { pending: false, value: String(Math.round(Number(seed.spend) * 104)) },
  ctr: metric(0.0121 - index * 0.0013),
  cpm: metric(9.6 + index * 0.8),
  platform_installs: { pending: false, value: String(Math.round(Number(seed.spend) / (1.3 + index * 0.2))) },
  platform_cpi: metric(1.3 + index * 0.2),
  campaign_count: index + 1,
  first_delivery_date: "2026-11-04",
  last_delivery_date: "2026-12-15",
  kind: "video",
  label: seed.label,
  platform_only: seed.platformOnly,
  platforms: ["meta"],
  score: null,
  thumbnail_url: null,
  attributes: [],
}));

export const findCampaign = (id: string): Row | undefined => CAMPAIGNS.find((row) => row.id === id);

export const buildCampaignDetail = (row: Row): Schemas["CampaignDetail"] => ({
  id: row.id,
  name: row.name,
  platform: row.platform,
  os: row.os,
  app_id: row.app_id,
  app_name: row.app_name,
  spend: row.spend,
  cpi: row.cpi,
  roas_d7: row.roas_d7,
  score: row.score,
  opportunity: row.opportunity,
  gates: row.gates,
  label: row.label,
  platform_only: row.platform_only,
  ad_account_id: "ad0c0000-0000-4000-8000-000000000001",
  external_id: `1202114588300${row.id.slice(-5)}`,
  status: "ACTIVE",
  evaluation: buildEvaluation(row),
  cohort_curve: buildCohort(row),
  velocity: buildVelocity(row),
  creatives: row.label === "learning" ? [] : CREATIVES,
  latest_recommendation: null,
});
