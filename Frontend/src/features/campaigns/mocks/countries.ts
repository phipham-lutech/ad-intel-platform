import { buildDailyReport } from "./daily";

import type { Schemas } from "../../../api/client";
import type { CountryFigures, CountryReport, DailyFigures, RevenueSplit } from "../api";

type Metric = Schemas["Metric"];

const COUNTRIES: readonly (readonly [code: string, spendShare: number, roasFactor: number, cpiFactor: number])[] = [
  ["US", 0.655, 1.08, 1.12],
  ["GB", 0.088, 0.96, 1.02],
  ["AU", 0.064, 1.12, 1.05],
  ["CA", 0.058, 0.91, 0.98],
  ["DE", 0.047, 0.84, 1.07],
  ["JP", 0.031, 1.21, 1.3],
  ["FR", 0.022, 0.79, 0.94],
  ["BR", 0.016, 0.52, 0.41],
  ["VN", 0.011, 0.36, 0.28],
  ["ZZ", 0.008, 0.7, 0.9],
];

const scaled = (metric: Metric, factor: number, digits: number): Metric =>
  metric.pending || metric.value === null
    ? metric
    : { pending: false, value: (Number(metric.value) * factor).toFixed(digits) };

const scaleSplit = (split: RevenueSplit, factor: number, digits: number): RevenueSplit => ({
  ad: scaled(split.ad, factor, digits),
  iap: scaled(split.iap, factor, digits),
  sub: scaled(split.sub, factor, digits),
  counted: scaled(split.counted, factor, digits),
});

const countryFigures = (
  totals: CountryFigures,
  share: number,
  roasFactor: number,
  cpiFactor: number,
): CountryFigures => {
  const installShare = share / cpiFactor;
  return {
    spend: scaled(totals.spend, share, 4),
    impressions: scaled(totals.impressions, share, 0),
    link_clicks: scaled(totals.link_clicks, share, 0),
    cpm: scaled(totals.cpm, cpiFactor, 6),
    ctr: scaled(totals.ctr, 1 / Math.sqrt(cpiFactor), 6),
    installs: scaled(totals.installs, installShare, 0),
    platform_installs: scaled(totals.platform_installs, installShare, 0),
    cpi: scaled(totals.cpi, cpiFactor, 6),
    revenue_d0: scaleSplit(totals.revenue_d0, share * roasFactor, 4),
    roas_d0: scaleSplit(totals.roas_d0, roasFactor, 6),
    revenue_dn: scaleSplit(totals.revenue_dn, share * roasFactor, 4),
    roas_dn: scaleSplit(totals.roas_dn, roasFactor, 6),
  };
};

const pickFigures = (figures: DailyFigures): CountryFigures => ({
  spend: { value: figures.spend, pending: false },
  impressions: figures.impressions,
  link_clicks: figures.link_clicks,
  cpm: figures.cpm,
  ctr: figures.ctr,
  installs: figures.installs,
  platform_installs: figures.platform_installs,
  cpi: figures.cpi,
  revenue_d0: figures.revenue_d0,
  roas_d0: figures.roas_d0,
  revenue_dn: figures.revenue_dn,
  roas_dn: figures.roas_dn,
});

export const buildCountryReport = (
  row: Schemas["CampaignRow"],
  from?: string | null,
  to?: string | null,
): CountryReport => {
  const daily = buildDailyReport(row, from, to);
  const totals = pickFigures(daily.totals);
  return {
    from: daily.from,
    to: daily.to,
    freshness: daily.freshness,
    delivery_coverage: { active_days: daily.days.length, missing_days: [], blocked_by: null },
    totals,
    rows:
      daily.days.length === 0
        ? []
        : COUNTRIES.map(([code, share, roasFactor, cpiFactor]) => ({
            country_code: code,
            ...countryFigures(totals, share, roasFactor, cpiFactor),
          })),
  };
};
