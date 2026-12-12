import type { OverviewKpi, OverviewPoint, OverviewResponse } from "./contract";

const DAY_MS = 86_400_000;
const IMMATURE_COHORT_DAYS = 5;

const DEFAULT_KPIS: OverviewKpi[] = [
  { key: "spend", value: "412860.00", deltaPct: "8.4" },
  { key: "installs", value: "286104", deltaPct: "5.1" },
  { key: "cpi", value: "1.44", deltaPct: "3.2" },
  { key: "roasD7", value: "0.4860", deltaPct: "-1.9" },
  { key: "winners", value: "37", deltaPct: "4" },
  { key: "dataTrust", value: "93", deltaPct: null },
];

const PENDING_KPIS: OverviewKpi[] = [
  { key: "spend", value: "12480.00", deltaPct: "2.0" },
  { key: "installs", value: null, deltaPct: null },
  { key: "cpi", value: null, deltaPct: null },
  { key: "roasD7", value: null, deltaPct: null },
  { key: "winners", value: "0", deltaPct: "0" },
  { key: "dataTrust", value: "71", deltaPct: null },
];

export interface OverviewQuery {
  app: string | null;
  os: string | null;
  from: string;
  to: string;
}

const isPendingScenario = (query: OverviewQuery): boolean => query.app === "com.lutech.fitplan" && query.os === "ios";

const parseDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

const buildSeries = (from: string, to: string): OverviewPoint[] => {
  const start = parseDay(from);
  const end = parseDay(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const days = Math.round((end - start) / DAY_MS) + 1;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
    const noise = Math.sin(index * 12.9898) * 0.5;
    const wave = Math.round(Math.sin(index / 3) * 900 + noise * 1200);
    const spend = 11000 + index * 120 + wave;
    const roas = 0.42 + Math.sin(index / 4) * 0.03 + noise * 0.025;
    return {
      date,
      spend: spend.toFixed(2),
      roasD7: index >= days - IMMATURE_COHORT_DAYS ? null : roas.toFixed(4),
    };
  });
};

export const buildOverview = (query: OverviewQuery): OverviewResponse => ({
  kpis: isPendingScenario(query) ? PENDING_KPIS : DEFAULT_KPIS,
  series: buildSeries(query.from, query.to),
  dataAsOf: "2026-12-13T09:15:00+07:00",
});
