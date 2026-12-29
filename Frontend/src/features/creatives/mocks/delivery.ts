import { resolveRange } from "../../../components/filters";

import type { Schemas } from "../../../api/client";
import type { DateWindow } from "../../../components/filters";
import type { DailyFigures, DailyReport, DailyRow, RevenueSplit } from "../contract";

type Metric = Schemas["Metric"];

const DAY_MS = 86_400_000;
const PENDING: Metric = { pending: true, value: null };
export const NOT_APPLICABLE: Metric = { pending: false, value: null };
const PENDING_SPLIT: RevenueSplit = { ad: PENDING, iap: PENDING, sub: PENDING, counted: PENDING };

export interface DeliveryProfile {
  seed: number;
  spend: number;
  firstDelivery: string;
  lastDelivery: string;
  hookRatio: number | null;
  hasCohort: boolean;
  syncedAt: string;
}

interface DayAmounts {
  date: string;
  spend: number;
  impressions: number;
  clicks: number;
  hookViews: number;
  platformInstalls: number;
  installs: number;
  revenueAd: number;
  revenueIap: number;
}

const toDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const value = (amount: number, digits = 4): Metric => ({ pending: false, value: amount.toFixed(digits) });

const ratio = (numerator: number, denominator: number, scale = 1): Metric =>
  denominator === 0 ? NOT_APPLICABLE : value((numerator * scale) / denominator, 6);

const wave = (seed: number, index: number, spread: number): number =>
  1 + spread * Math.sin(index * 0.73 + seed) + spread * 0.45 * Math.cos(index * 1.9 + seed / 4);

export const activeDays = (profile: DeliveryProfile): string[] => {
  const days: string[] = [];
  for (let day = toDay(profile.firstDelivery); day <= toDay(profile.lastDelivery); day += DAY_MS) {
    days.push(isoDay(day));
  }
  return days;
};

const amountsOf = (profile: DeliveryProfile): DayAmounts[] => {
  const days = activeDays(profile);
  const ramp = (index: number): number => Math.min(1, 0.35 + index / 6) * wave(profile.seed, index, 0.28);
  const total = days.reduce((sum, _, index) => sum + ramp(index), 0) || 1;
  return days.map((date, index) => {
    const spend = (profile.spend * ramp(index)) / total;
    const cpm = (5.5 + (profile.seed % 9)) * wave(profile.seed + 2, index, 0.12);
    const impressions = Math.round((spend / cpm) * 1000);
    const ctr = (0.006 + (profile.seed % 13) * 0.0011) * wave(profile.seed + 5, index, 0.15);
    const clicks = Math.round(impressions * ctr);
    const hookRatio = profile.hookRatio === null ? 0 : profile.hookRatio * wave(profile.seed + 11, index, 0.14);
    const hookViews = Math.round(impressions * hookRatio);
    const cvr = (0.12 + (profile.seed % 7) * 0.02) * wave(profile.seed + 7, index, 0.1);
    const platformInstalls = Math.round(clicks * cvr);
    const installs = Math.round(platformInstalls * 0.86);
    const revenueAd = installs * 2.2 * wave(profile.seed + 3, index, 0.25);
    const revenueIap = installs * 0.9 * wave(profile.seed + 13, index, 0.4);
    return { date, spend, impressions, clicks, hookViews, platformInstalls, installs, revenueAd, revenueIap };
  });
};

const sum = (rows: readonly DayAmounts[], key: Exclude<keyof DayAmounts, "date">): number =>
  rows.reduce((total, row) => total + row[key], 0);

const split = (ad: number, iap: number): RevenueSplit => ({
  ad: value(ad),
  iap: value(iap),
  sub: value(0),
  counted: value(ad + iap),
});

const splitRatio = (ad: number, iap: number, spend: number): RevenueSplit => ({
  ad: ratio(ad, spend),
  iap: ratio(iap, spend),
  sub: spend === 0 ? NOT_APPLICABLE : value(0, 6),
  counted: ratio(ad + iap, spend),
});

const figuresOf = (rows: readonly DayAmounts[], profile: DeliveryProfile): DailyFigures => {
  const spend = sum(rows, "spend");
  const impressions = sum(rows, "impressions");
  const clicks = sum(rows, "clicks");
  const platformInstalls = sum(rows, "platformInstalls");
  const installs = sum(rows, "installs");
  const ad = sum(rows, "revenueAd");
  const iap = sum(rows, "revenueIap");
  const cohort = profile.hasCohort;
  return {
    spend: spend.toFixed(4),
    impressions: value(impressions, 0),
    link_clicks: value(clicks, 0),
    cpm: ratio(spend, impressions, 1000),
    ctr: ratio(clicks, impressions),
    cpc: ratio(spend, clicks),
    installs: cohort ? value(installs, 0) : PENDING,
    platform_installs: value(platformInstalls, 0),
    cpi: cohort ? ratio(spend, installs) : PENDING,
    ipm: cohort ? ratio(installs, impressions, 1000) : PENDING,
    platform_cpi: ratio(spend, platformInstalls),
    hook_rate: profile.hookRatio === null ? NOT_APPLICABLE : ratio(sum(rows, "hookViews"), impressions),
    revenue_d0: cohort ? split(ad * 0.42, iap) : PENDING_SPLIT,
    roas_d0: cohort ? splitRatio(ad * 0.42, iap, spend) : PENDING_SPLIT,
    revenue_dn: cohort ? split(ad, iap) : PENDING_SPLIT,
    roas_dn: cohort ? splitRatio(ad, iap, spend) : PENDING_SPLIT,
    dn_age: null,
  };
};

const within = (window: DateWindow) => (row: DayAmounts) => row.date >= window.from && row.date <= window.to;

export const windowOf = (params: URLSearchParams): DateWindow => {
  const from = params.get("from");
  const to = params.get("to");
  return from !== null && to !== null ? { from, to } : resolveRange("30d");
};

export const totalsFor = (profile: DeliveryProfile, window?: DateWindow): DailyFigures => {
  const rows = amountsOf(profile);
  return figuresOf(window === undefined ? rows : rows.filter(within(window)), profile);
};

const cohortAges = (rows: readonly DayAmounts[], profile: DeliveryProfile): DailyReport["cohort_ages"] => {
  if (!profile.hasCohort || rows.length === 0) return [];
  const ad = sum(rows, "revenueAd");
  const iap = sum(rows, "revenueIap");
  return [
    { age: "d0", install_days: rows.length, revenue: split(ad * 0.42, iap) },
    { age: "d3", install_days: rows.length, revenue: split(ad * 0.8, iap) },
    { age: "d7", install_days: rows.length, revenue: split(ad, iap) },
  ];
};

export const reportFor = (profile: DeliveryProfile, window: DateWindow): DailyReport => {
  const rows = amountsOf(profile).filter(within(window));
  const days: DailyRow[] = rows.map((row) => ({
    date: row.date,
    ...figuresOf([row], profile),
    dn_age: profile.hasCohort ? "d7" : null,
  }));
  return {
    from: window.from,
    to: window.to,
    freshness: { delivery_synced_at: profile.syncedAt, cohort_synced_at: profile.hasCohort ? profile.syncedAt : null },
    totals: figuresOf(rows, profile),
    cohort_ages: cohortAges(rows, profile),
    days,
  };
};

export const relativeDay = (offset: number, now: Date = new Date()): string => {
  const { to } = resolveRange("7d", now);
  return isoDay(toDay(to) - offset * DAY_MS);
};
