import { mapMeasure } from "./report.mapper";

import type { CreativeFacts, FormulaWeights, RecommendationHeader } from "./analytics.repository";
import type {
  AnalyticsCampaignDetail,
  AnalyticsCampaignList,
  AnalyticsCreativeList,
  AnalyticsCreativeSummary,
  AnalyticsOverview,
  CampaignRow as ContractCampaignRow,
  CreativeRow as ContractCreativeRow,
  Gates,
  Plain,
} from "./analytics.types";
import type { CursorPage, Metric } from "../../openapi/contract/common.dto";
import type {
  CampaignDetail,
  CampaignRow,
  CohortPoint,
  CreativeRow,
  CreativeSummary,
  EvaluationSummary,
  GateResult,
  Overview,
  ScoreComponent,
  VelocityPoint,
} from "../../openapi/contract/evaluation.dto";

// Everything here renames fields and wraps values for the Frontend DTOs. No value is added, compared or divided: the
// numbers are the strings data-core sent (ADR 0001).

// A Creative whose media kind is not known yet is shown as a video, the kind most ads are.
const DEFAULT_MEDIA_KIND = "video";

const GATE_NAMES = {
  G1: "g1_days",
  G2: "g2_spend",
  G3: "g3_installs",
  G4: "g4_trust",
  G5: "g5_stability",
} as const;

const COMPONENT_KEYS = ["rev", "acq", "conv", "ret", "stab", "trust"] as const;

export function metric(value: string | number | null, pending: boolean): Plain<Metric> {
  return { value: value === null ? null : String(value), pending };
}

export function mapOverview(overview: AnalyticsOverview): Plain<Overview> {
  const { kpis } = overview;
  return {
    kpis: {
      spend: kpis.spend_usd,
      installs: metric(kpis.attributed_installs, kpis.mmp_pending),
      cpi: metric(kpis.cpi, kpis.mmp_pending),
      roas_d7: metric(kpis.roas, kpis.mmp_pending),
      winners: kpis.winners,
      data_trust: kpis.data_trust,
    },
    daily: overview.daily.map((point) => ({
      date: point.date,
      spend: point.spend_usd,
      roas_d7: metric(point.roas, point.attributed_installs === null),
    })),
    by_platform: overview.by_platform.map((split) => ({ platform: split.platform_code, spend: split.spend_usd })),
    recent_label_changes: overview.label_changes.map((change) => ({
      level: change.level,
      subject_id: change.subject_id,
      name: change.subject_name,
      from_label: change.from_label,
      to_label: change.to_label,
      changed_on: change.changed_on,
    })),
  };
}

// Only the Gates that have an outcome are listed: before the first Evaluation none of them has one.
function mapGateFlags(gates: Gates): Plain<GateResult>[] {
  const flags: [GateResult["gate"], boolean | null][] = [
    ["g1_days", gates.g1_days],
    ["g2_spend", gates.g2_spend],
    ["g3_installs", gates.g3_installs],
    ["g4_trust", gates.g4_trust],
    ["g5_stability", gates.g5_stability],
  ];
  return flags.flatMap(([gate, passed]) =>
    passed === null ? [] : [{ gate, passed, observed: null, threshold: null }],
  );
}

export function mapCampaignRow(row: ContractCampaignRow, appName: string | null): Plain<CampaignRow> {
  return {
    id: row.campaign_id,
    name: row.name,
    platform: row.platform_code,
    os: row.os,
    app_id: row.app_id,
    app_name: appName,
    spend: row.spend_usd,
    cpi: metric(row.cpi, row.mmp_pending),
    roas_d7: metric(row.roas, row.mmp_pending),
    score: row.score,
    opportunity: row.opportunity,
    gates: mapGateFlags(row.gates),
    label: row.label,
    // The Campaign list of the contract carries no platform_only flag; only Creative level Evaluations can be.
    platform_only: false,
  };
}

export function mapCampaignPage(
  list: AnalyticsCampaignList,
  appNames: ReadonlyMap<string, string>,
): CursorPage<Plain<CampaignRow>> {
  return {
    items: list.rows.map((row) => mapCampaignRow(row, appNames.get(row.app_id) ?? null)),
    next_cursor: list.next_cursor,
  };
}

function mapAttributes(facts: CreativeFacts | undefined): Plain<CreativeRow>["attributes"] {
  return (facts?.attributes ?? []).map((attribute) => ({
    attribute: attribute.attribute,
    value: attribute.value,
    source: attribute.source,
    confidence: attribute.confidence,
  }));
}

export function mapCreativeRow(row: ContractCreativeRow, facts: CreativeFacts | undefined): Plain<CreativeRow> {
  return {
    id: row.creative_id,
    display_name: row.display_name,
    kind: facts?.kind ?? DEFAULT_MEDIA_KIND,
    thumbnail_url: row.thumbnail_url,
    platforms: [row.platform_code],
    spend: row.spend_usd,
    ipm: metric(row.ipm, row.mmp_pending),
    hook_rate: metric(row.hook_rate, false),
    impressions: metric(row.impressions, false),
    ctr: mapMeasure(row.ctr),
    cpm: mapMeasure(row.cpm),
    platform_installs: mapMeasure(row.platform_installs),
    platform_cpi: mapMeasure(row.platform_cpi),
    campaign_count: row.campaign_count,
    first_delivery_date: row.first_delivery_date,
    last_delivery_date: row.last_delivery_date,
    score: row.score,
    label: row.label,
    platform_only: row.platform_only,
    attributes: mapAttributes(facts),
  };
}

export function mapCreativePage(
  list: AnalyticsCreativeList,
  facts: ReadonlyMap<string, CreativeFacts>,
): CursorPage<Plain<CreativeRow>> {
  return {
    items: list.rows.map((row) => mapCreativeRow(row, facts.get(row.creative_id))),
    next_cursor: list.next_cursor,
  };
}

export function mapCreativeSummary(summary: AnalyticsCreativeSummary): Plain<CreativeSummary> {
  return {
    creatives: summary.creatives,
    with_ai_attributes: summary.ai_attributed,
    multi_campaign: summary.multi_campaign,
    latest_delivery_date: summary.latest_delivery_date,
  };
}

function mapEvaluation(
  detail: AnalyticsCampaignDetail,
  weights: FormulaWeights | null,
): Plain<EvaluationSummary> | null {
  const evaluation = detail.evaluation;
  if (evaluation === null) return null;
  const components: Plain<ScoreComponent>[] = COMPONENT_KEYS.map((component) => ({
    component,
    weight: weights?.[component] ?? "0",
    percentile: evaluation.components[`s_${component}`],
  }));
  return {
    id: evaluation.evaluation_id,
    eval_date: evaluation.eval_date,
    platform: detail.campaign.platform_code,
    os: detail.campaign.os,
    cohort_age: evaluation.cohort_age,
    formula_version_id: evaluation.formula_version_id,
    peer_size: evaluation.peer_size,
    score: evaluation.score,
    opportunity: evaluation.opportunity,
    label: evaluation.label,
    data_trust: evaluation.data_trust,
    platform_only: evaluation.platform_only,
    gates: evaluation.gates.map((gate) => ({
      gate: GATE_NAMES[gate.gate],
      passed: gate.passed,
      observed: gate.observed,
      threshold: gate.threshold,
    })),
    score_breakdown: components,
  };
}

function mapCohortCurve(detail: AnalyticsCampaignDetail): Plain<CohortPoint>[] {
  return detail.cohort_curve.map((point) => {
    // ROAS and LTV divide counted_rev, the money of the streams the App has (ADR 0012).
    const pending = point.counted_rev === null || point.attributed_installs === null;
    return { age: point.cohort_age, roas: metric(point.roas, pending), ltv: metric(point.ltv, pending) };
  });
}

function mapVelocity(detail: AnalyticsCampaignDetail): Plain<VelocityPoint>[] {
  const pending = detail.totals.mmp_pending;
  return detail.trend.flatMap((point) => [
    {
      date: point.date,
      metric: "roas_d7" as const,
      value: metric(point.roas, pending && point.roas === null),
      velocity: point.roas_velocity,
      acceleration: point.roas_acceleration,
    },
    {
      date: point.date,
      metric: "ipm" as const,
      value: metric(point.ipm, pending && point.ipm === null),
      velocity: point.ipm_velocity,
      acceleration: point.ipm_acceleration,
    },
  ]);
}

export interface CampaignDetailExtras {
  adAccountId: string;
  externalId: string;
  appName: string | null;
  weights: FormulaWeights | null;
  recommendation: RecommendationHeader | null;
  creativeFacts: ReadonlyMap<string, CreativeFacts>;
}

export function mapCampaignDetail(
  detail: AnalyticsCampaignDetail,
  extras: CampaignDetailExtras,
): Plain<CampaignDetail> {
  const { campaign, totals } = detail;
  const evaluation = mapEvaluation(detail, extras.weights);
  return {
    id: campaign.campaign_id,
    name: campaign.name,
    platform: campaign.platform_code,
    os: campaign.os,
    app_id: campaign.app_id,
    app_name: extras.appName,
    spend: totals.spend_usd,
    cpi: metric(totals.cpi, totals.mmp_pending),
    roas_d7: metric(totals.roas, totals.mmp_pending),
    score: evaluation?.score ?? null,
    opportunity: evaluation?.opportunity ?? null,
    gates: evaluation?.gates ?? [],
    label: evaluation?.label ?? null,
    platform_only: evaluation?.platform_only ?? false,
    ad_account_id: extras.adAccountId,
    external_id: extras.externalId,
    status: campaign.status,
    evaluation,
    cohort_curve: mapCohortCurve(detail),
    velocity: mapVelocity(detail),
    // The child Creative of the contract carries no IPM, Hook Rate or Attributes; the Creative list has them.
    creatives: detail.creatives.map((child) => {
      const facts = extras.creativeFacts.get(child.creative_id);
      return {
        id: child.creative_id,
        display_name: child.display_name,
        kind: facts?.kind ?? DEFAULT_MEDIA_KIND,
        thumbnail_url: facts?.thumbnailUrl ?? null,
        platforms: [campaign.platform_code],
        spend: child.spend_usd,
        ipm: metric(null, false),
        hook_rate: metric(null, false),
        impressions: metric(null, false),
        ctr: metric(null, false),
        cpm: metric(null, false),
        platform_installs: metric(null, false),
        platform_cpi: metric(null, false),
        campaign_count: 1,
        first_delivery_date: null,
        last_delivery_date: null,
        score: child.score,
        label: child.label,
        platform_only: false,
        attributes: mapAttributes(facts),
      };
    }),
    latest_recommendation: extras.recommendation,
  };
}
