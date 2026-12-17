import { mapCampaignDetail, mapCampaignRow, mapCreativeRow, mapOverview, metric } from "./analytics.mapper";
import {
  AnalyticsCampaignDetail,
  AnalyticsCampaignList,
  AnalyticsCreativeList,
  AnalyticsOverview,
} from "./analytics.types";
import { contractExample, firstOf } from "./testing/contract-examples";

const overview = contractExample("analytics-overview.v1", AnalyticsOverview, "AnalyticsOverview", "busy");
const campaignRow = firstOf(
  contractExample("analytics-campaign-list.v1", AnalyticsCampaignList, "AnalyticsCampaignList", "page").rows,
);
const creativeRow = firstOf(
  contractExample("analytics-creative-list.v1", AnalyticsCreativeList, "AnalyticsCreativeList", "page").rows,
);
const detail = contractExample(
  "analytics-campaign-detail.v1",
  AnalyticsCampaignDetail,
  "AnalyticsCampaignDetail",
  "evaluated",
);
const unevaluated = contractExample(
  "analytics-campaign-detail.v1",
  AnalyticsCampaignDetail,
  "AnalyticsCampaignDetail",
  "unevaluated",
);

const EXTRAS = {
  adAccountId: "ad-account",
  externalId: "ext",
  appName: null,
  weights: null,
  recommendation: null,
  creativeFacts: new Map(),
};

function numbers(value: unknown, path = "$"): string[] {
  if (typeof value === "number") return [path];
  if (Array.isArray(value)) return value.flatMap((item, index) => numbers(item, `${path}[${String(index)}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => numbers(item, `${path}.${key}`));
  }
  return [];
}

describe("metric", () => {
  it("keeps a null value null and never turns it into zero", () => {
    expect(metric(null, true)).toEqual({ value: null, pending: true });
    expect(metric(null, false)).toEqual({ value: null, pending: false });
    expect(metric("0", false)).toEqual({ value: "0", pending: false });
    expect(metric(0, false)).toEqual({ value: "0", pending: false });
  });
});

describe("mapOverview", () => {
  it("keeps Pending and Zero apart in the daily series", () => {
    const mapped = mapOverview(overview);
    expect(mapped.daily[0]).toMatchObject({ spend: "3410.2000", roas_d7: { value: null, pending: true } });
    expect(mapped.daily[1]).toMatchObject({ spend: "0", roas_d7: { value: null, pending: false } });
  });

  it("copies the decimal strings of data-core without reformatting them", () => {
    const mapped = mapOverview(overview);
    expect(mapped.kpis.spend).toBe(overview.kpis.spend_usd);
    expect(mapped.kpis.cpi.value).toBe(overview.kpis.cpi);
  });
});

describe("mapCampaignRow", () => {
  it("lists no Gate for a Campaign that has no Evaluation yet", () => {
    const row = {
      ...campaignRow,
      gates: { g1_days: null, g2_spend: null, g3_installs: null, g4_trust: null, g5_stability: null },
    };
    expect(mapCampaignRow(row, null).gates).toEqual([]);
  });

  it("lists a failed Gate as failed and skips only the Gates without an outcome", () => {
    const row = { ...campaignRow, gates: { ...campaignRow.gates, g2_spend: false, g3_installs: null } };
    expect(mapCampaignRow(row, null).gates.map((gate) => [gate.gate, gate.passed])).toEqual([
      ["g1_days", true],
      ["g2_spend", false],
      ["g4_trust", true],
      ["g5_stability", true],
    ]);
  });

  it("marks an MMP-derived metric pending when some input is Pending", () => {
    const mapped = mapCampaignRow({ ...campaignRow, mmp_pending: true, cpi: null }, null);
    expect(mapped.cpi).toEqual({ value: null, pending: true });
    expect(mapped.roas_d7.pending).toBe(true);
  });
});

describe("mapCreativeRow", () => {
  it("uses the known media kind and falls back to video when there is none", () => {
    expect(mapCreativeRow(creativeRow as never, { kind: "playable", thumbnailUrl: null, attributes: [] }).kind).toBe(
      "playable",
    );
    expect(mapCreativeRow(creativeRow as never, undefined).kind).toBe("video");
  });

  it("does not mark Hook Rate pending because of MMP data it does not use", () => {
    const row = { ...creativeRow, mmp_pending: true } as never;
    const mapped = mapCreativeRow(row, undefined);
    expect(mapped.hook_rate.pending).toBe(false);
    expect(mapped.ipm.pending).toBe(true);
  });
});

describe("mapCampaignDetail", () => {
  it("emits only decimal strings for metrics: the only numbers are counts", () => {
    const mapped = mapCampaignDetail(detail, EXTRAS);
    expect(numbers(mapped)).toEqual(expect.arrayContaining(["$.evaluation.peer_size"]));
    const counts = numbers(mapped).filter((path) => !/(peer_size|campaign_count)$/.test(path));
    expect(counts).toEqual([]);
  });

  it("falls back to zero weight only when the formula version cannot be read", () => {
    const mapped = mapCampaignDetail(detail, EXTRAS);
    expect(mapped.evaluation?.score_breakdown.map((component) => component.weight)).toEqual(Array(6).fill("0"));
  });

  it("shows Pending revenue or installs in the Cohort curve as pending, not zero", () => {
    const mapped = mapCampaignDetail(detail, EXTRAS);
    expect(mapped.cohort_curve.map((point) => point.roas.pending)).toEqual(
      detail.cohort_curve.map((point) => point.counted_rev === null || point.attributed_installs === null),
    );
  });

  it("reads the counted revenue: a missing gross IAP figure does not hold the Cohort curve back", () => {
    const [first] = detail.cohort_curve;
    if (first === undefined) {
      throw new Error("the example has a Cohort curve");
    }
    const point = { ...first, iap_rev: null, total_rev: null };
    const mapped = mapCampaignDetail({ ...detail, cohort_curve: [point] }, EXTRAS);
    expect(mapped.cohort_curve[0]?.roas.pending).toBe(false);
  });

  it("has no Evaluation, Gates, label or score for an unevaluated Campaign", () => {
    const mapped = mapCampaignDetail(unevaluated, EXTRAS);
    expect(mapped).toMatchObject({
      evaluation: null,
      gates: [],
      label: null,
      score: null,
      opportunity: null,
      platform_only: false,
    });
  });
});
