import type {
  AnalyticsCountryReport,
  AnalyticsDailyReport,
  InternalCountryFigures,
  InternalDailyFigures,
  InternalFreshness,
  InternalRevenueSplit,
  Measure,
  Plain,
} from "./analytics.types";
import type { Metric } from "../../openapi/contract/common.dto";
import type {
  CountryFigures,
  CountryReport,
  DailyFigures,
  DailyReport,
  DataFreshness,
  RevenueSplit,
} from "../../openapi/contract/report.dto";

// Renames only: every figure, its pending flag and the Dn age come from data-core as they are (ADR 0001).

export function pendingMetric(): Plain<Metric> {
  return { value: null, pending: true };
}

export function mapMeasure(measure: Measure): Plain<Metric> {
  return { value: measure.value, pending: measure.pending };
}

function mapSplit(split: InternalRevenueSplit): Plain<RevenueSplit> {
  return {
    ad: mapMeasure(split.ad),
    iap: mapMeasure(split.iap),
    sub: mapMeasure(split.sub),
    counted: mapMeasure(split.counted),
  };
}

function mapFreshness(freshness: InternalFreshness): Plain<DataFreshness> {
  return { delivery_synced_at: freshness.delivery_synced_at, cohort_synced_at: freshness.cohort_synced_at };
}

type SharedFigures = Omit<CountryFigures, "spend">;

function mapSharedFigures(figures: Omit<InternalCountryFigures, "spend_usd">): Plain<SharedFigures> {
  return {
    impressions: mapMeasure(figures.impressions),
    link_clicks: mapMeasure(figures.link_clicks),
    cpm: mapMeasure(figures.cpm),
    ctr: mapMeasure(figures.ctr),
    installs: mapMeasure(figures.installs),
    platform_installs: mapMeasure(figures.platform_installs),
    cpi: mapMeasure(figures.cpi),
    revenue_d0: mapSplit(figures.earned_d0),
    roas_d0: mapSplit(figures.roas_d0),
    revenue_dn: mapSplit(figures.earned_dn),
    roas_dn: mapSplit(figures.roas_dn),
  };
}

export function mapCountryFigures(figures: InternalCountryFigures): Plain<CountryFigures> {
  return { spend: mapMeasure(figures.spend_usd), ...mapSharedFigures(figures) };
}

export function mapDailyFigures(figures: InternalDailyFigures): Plain<DailyFigures> {
  return {
    spend: figures.spend_usd,
    ...mapSharedFigures(figures),
    cpc: mapMeasure(figures.cpc),
    ipm: mapMeasure(figures.ipm),
    platform_cpi: mapMeasure(figures.platform_cpi),
    hook_rate: mapMeasure(figures.hook_rate),
    dn_age: figures.dn_age,
  };
}

export function mapDailyReport(report: AnalyticsDailyReport): Plain<DailyReport> {
  return {
    from: report.range.from,
    to: report.range.to,
    freshness: mapFreshness(report.freshness),
    totals: mapDailyFigures(report.totals),
    cohort_ages: report.cohort_ages.map((found) => ({
      age: found.age,
      install_days: found.install_days,
      revenue: mapSplit(found.earned),
    })),
    days: report.days.map((day) => ({ date: day.date, ...mapDailyFigures(day.figures) })),
  };
}

export function mapCountryReport(report: AnalyticsCountryReport): Plain<CountryReport> {
  return {
    from: report.range.from,
    to: report.range.to,
    freshness: mapFreshness(report.freshness),
    delivery_coverage: { ...report.delivery_coverage },
    totals: mapCountryFigures(report.totals),
    rows: report.rows.map((row) => ({ country_code: row.country_code, ...mapCountryFigures(row.figures) })),
  };
}

function pendingSplit(): Plain<RevenueSplit> {
  return { ad: pendingMetric(), iap: pendingMetric(), sub: pendingMetric(), counted: pendingMetric() };
}

// Figures for an answer that does not read the analytics path (a merge or split): every number waits for a re-read.
export function pendingFigures(): Plain<DailyFigures> {
  return {
    spend: "0",
    impressions: pendingMetric(),
    link_clicks: pendingMetric(),
    cpm: pendingMetric(),
    ctr: pendingMetric(),
    installs: pendingMetric(),
    platform_installs: pendingMetric(),
    cpi: pendingMetric(),
    revenue_d0: pendingSplit(),
    roas_d0: pendingSplit(),
    revenue_dn: pendingSplit(),
    roas_dn: pendingSplit(),
    cpc: pendingMetric(),
    ipm: pendingMetric(),
    platform_cpi: pendingMetric(),
    hook_rate: pendingMetric(),
    dn_age: null,
  };
}
