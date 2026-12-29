import { resolveRange } from "../../../components/filters";

import type { Schemas } from "../../../api/client";
import type { DailyFigures, DailyReport, DailyRow, RevenueSplit } from "../api";

type Row = Schemas["CampaignRow"];
type Metric = Schemas["Metric"];
type Age = Schemas["CohortAge"];

const DAY_MS = 86_400_000;
const AGES: readonly (readonly [Age, number, number])[] = [
  ["d0", 0, 1],
  ["d1", 1, 1.45],
  ["d3", 3, 1.9],
  ["d7", 7, 2.4],
  ["d14", 14, 2.85],
  ["d30", 30, 3.4],
];

const MIX: Record<string, readonly [number, number, number]> = {
  "Block Jewel Puzzle": [0.58, 0.31, 0.11],
  "Sort Master 3D": [1, 0, 0],
  "FitPlan: Home Workout": [0.06, 0.12, 0.82],
};
const DEFAULT_MIX = [0.7, 0.3, 0] as const;

const PENDING: Metric = { pending: true, value: null };
const ZERO_SPLIT_PENDING: RevenueSplit = { ad: PENDING, iap: PENDING, sub: PENDING, counted: PENDING };

const value = (amount: number, digits = 4): Metric => ({ pending: false, value: amount.toFixed(digits) });

const ratio = (numerator: number, denominator: number): Metric =>
  denominator === 0 ? { pending: false, value: null } : value(numerator / denominator, 6);

const seedOf = (id: string): number =>
  Array.from({ length: id.length }, (_, index) => id.charCodeAt(index)).reduce(
    (sum, code) => (sum * 31 + code) % 9973,
    7,
  );

const wave = (seed: number, index: number, spread: number): number =>
  1 + spread * Math.sin(index * 0.61 + seed) + spread * 0.5 * Math.cos(index * 1.7 + seed / 3);

const toDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (day: number): string => new Date(day).toISOString().slice(0, 10);

interface Amounts {
  elapsed: number;
  spend: number;
  impressions: number;
  clicks: number;
  hookViews: number;
  installs: number | null;
  platformInstalls: number;
  d0: readonly [number, number, number] | null;
  dn: readonly [number, number, number] | null;
  subPending: boolean;
}

const split = (amounts: readonly [number, number, number] | null, spend: number, subPending: boolean) => {
  if (amounts === null) return { revenue: ZERO_SPLIT_PENDING, roas: ZERO_SPLIT_PENDING };
  const [ad, iap, sub] = amounts;
  const counted = ad + iap + sub;
  return {
    revenue: {
      ad: value(ad),
      iap: value(iap),
      sub: subPending ? PENDING : value(sub),
      counted: subPending ? PENDING : value(counted),
    },
    roas: {
      ad: ratio(ad, spend),
      iap: ratio(iap, spend),
      sub: subPending ? PENDING : ratio(sub, spend),
      counted: subPending ? PENDING : ratio(counted, spend),
    },
  };
};

const figuresOf = (amounts: Amounts, dnAge: Age | null): DailyFigures => {
  const { spend, impressions, clicks, installs } = amounts;
  const d0 = split(amounts.d0, spend, amounts.subPending);
  const dn = split(amounts.dn, spend, amounts.subPending);
  const installMetric = (compute: (count: number) => Metric): Metric =>
    installs === null ? PENDING : compute(installs);
  return {
    spend: spend.toFixed(4),
    impressions: value(impressions, 0),
    link_clicks: value(clicks, 0),
    cpm: ratio(spend * 1000, impressions),
    ctr: ratio(clicks, impressions),
    cpc: ratio(spend, clicks),
    installs: installMetric((count) => value(count, 0)),
    platform_installs: value(amounts.platformInstalls, 0),
    cpi: installMetric((count) => ratio(spend, count)),
    ipm: installMetric((count) => ratio(count * 1000, impressions)),
    platform_cpi: ratio(spend, amounts.platformInstalls),
    hook_rate: ratio(amounts.hookViews, impressions),
    revenue_d0: d0.revenue,
    roas_d0: d0.roas,
    revenue_dn: dn.revenue,
    roas_dn: dn.roas,
    dn_age: dnAge,
  };
};

const ageFor = (elapsed: number): readonly [Age, number] => {
  let found: readonly [Age, number] = ["d0", 1];
  for (const [age, minDays, factor] of AGES) if (elapsed >= minDays) found = [age, factor];
  return found;
};

const sumTriple = (rows: readonly (readonly [number, number, number])[]): [number, number, number] =>
  rows.reduce<[number, number, number]>((acc, row) => [acc[0] + row[0], acc[1] + row[1], acc[2] + row[2]], [0, 0, 0]);

const total = (days: readonly Amounts[]): Amounts => {
  const sum = (pick: (day: Amounts) => number): number => days.reduce((acc, day) => acc + pick(day), 0);
  const settled = days.filter((day) => day.d0 !== null && !day.subPending);
  const installs = days.filter((day) => day.installs !== null);
  return {
    elapsed: 0,
    spend: sum((day) => day.spend),
    impressions: sum((day) => day.impressions),
    clicks: sum((day) => day.clicks),
    hookViews: sum((day) => day.hookViews),
    installs: installs.length === 0 ? null : installs.reduce((acc, day) => acc + (day.installs ?? 0), 0),
    platformInstalls: sum((day) => day.platformInstalls),
    d0: settled.length === 0 ? null : sumTriple(settled.map((day) => day.d0 ?? [0, 0, 0])),
    dn: settled.length === 0 ? null : sumTriple(settled.map((day) => day.dn ?? [0, 0, 0])),
    subPending: false,
  };
};

const settledSpendRatio = (days: readonly Amounts[], totals: Amounts): DailyFigures => {
  const settledSpend = days
    .filter((day) => day.d0 !== null && !day.subPending)
    .reduce((acc, day) => acc + day.spend, 0);
  const figures = figuresOf(totals, null);
  const d0 = split(totals.d0, settledSpend, false);
  const dn = split(totals.dn, settledSpend, false);
  return { ...figures, roas_d0: d0.roas, roas_dn: dn.roas };
};

const cohortAges = (days: readonly Amounts[]): DailyReport["cohort_ages"] =>
  AGES.flatMap(([age, minDays, factor]) => {
    const reached = days.filter((day) => day.d0 !== null && !day.subPending && day.elapsed >= minDays);
    if (reached.length === 0) return [];
    const [ad, iap, sub] = sumTriple(reached.map((day) => day.d0 ?? [0, 0, 0]));
    return [
      {
        age,
        install_days: reached.length,
        revenue: split([ad * factor, iap * factor, sub * factor], 0, false).revenue,
      },
    ];
  });

export const buildDailyReport = (row: Row, from?: string | null, to?: string | null, now = new Date()): DailyReport => {
  const window = from && to ? { from, to } : resolveRange("30d", now);
  const seed = seedOf(row.id);
  const lastDay = toDay(window.to);
  const activeDays = Number(row.gates[0]?.observed ?? 0);
  const firstActive = lastDay - (activeDays - 1) * DAY_MS;
  const start = Math.max(toDay(window.from), firstActive);
  const roasD7 = row.roas_d7.pending || row.roas_d7.value === null ? null : Number(row.roas_d7.value);
  const mix = (row.app_name === null ? undefined : MIX[row.app_name]) ?? DEFAULT_MIX;
  const dailySpend = Number(row.spend) / Math.max(Math.min(activeDays, 30), 1);

  const days: Amounts[] = [];
  const dates: string[] = [];
  const ages: (Age | null)[] = [];
  for (let day = start, index = 0; day <= lastDay; day += DAY_MS, index += 1) {
    const elapsed = Math.round((lastDay - day) / DAY_MS);
    const spend = Math.max(dailySpend * wave(seed, index, 0.22), 40);
    const cpm = 9.5 * wave(seed + 3, index, 0.12);
    const impressions = Math.round((spend / cpm) * 1000);
    const clicks = Math.round(impressions * 0.0118 * wave(seed + 5, index, 0.15));
    const installs = Math.round(clicks * 0.34 * wave(seed + 7, index, 0.1));
    const adjustLate = elapsed === 0 || roasD7 === null;
    const roasD0 = roasD7 === null ? 0 : (roasD7 / 2.4) * wave(seed + 11, index, 0.18);
    const [age, factor] = ageFor(elapsed);
    const revenueD0 = spend * roasD0;
    const triple = (amount: number): readonly [number, number, number] => [
      amount * mix[0],
      amount * mix[1],
      amount * mix[2],
    ];
    days.push({
      elapsed,
      spend,
      impressions,
      clicks,
      hookViews: Math.round(impressions * 0.27 * wave(seed + 13, index, 0.1)),
      installs: adjustLate ? null : installs,
      platformInstalls: Math.round(installs * 1.14),
      d0: adjustLate ? null : triple(revenueD0),
      dn: adjustLate ? null : triple(revenueD0 * factor),
      subPending: elapsed === 1 && mix[2] > 0,
    });
    dates.push(isoOf(day));
    ages.push(adjustLate ? null : age);
  }

  const totals = total(days);
  const rows: DailyRow[] = days.map((amounts, index) => ({
    date: dates[index] ?? "",
    ...figuresOf(amounts, ages[index] ?? null),
  }));
  return {
    from: window.from,
    to: window.to,
    freshness: {
      delivery_synced_at: "2026-12-16T03:15:00Z",
      cohort_synced_at: roasD7 === null ? null : "2026-12-16T02:00:00Z",
    },
    totals: settledSpendRatio(days, totals),
    cohort_ages: cohortAges(days),
    days: rows,
  };
};
