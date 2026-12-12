import { APPS } from "./fixtures";

import type { Schemas } from "../../api/client";

const DAY_MS = 86_400_000;
const IMMATURE_COHORT_DAYS = 5;
const PENDING_APP = "com.lutech.fitplan";

const metric = (value: string | null): Schemas["Metric"] =>
  value === null ? { pending: true, value: null } : { pending: false, value };

const DEFAULT_KPIS: Schemas["OverviewKpis"] = {
  spend: "412860.0000",
  installs: metric("286104"),
  cpi: metric("1.4430"),
  roas_d7: metric("0.4860"),
  winners: 37,
  data_trust: "93.0",
};

const PENDING_KPIS: Schemas["OverviewKpis"] = {
  spend: "12480.0000",
  installs: metric(null),
  cpi: metric(null),
  roas_d7: metric(null),
  winners: 0,
  data_trust: "71.0",
};

const LABEL_CHANGES: Schemas["LabelChange"][] = [
  {
    changed_on: "2026-12-12",
    from_label: "candidate",
    level: "campaign",
    name: "SM_AND_T1_tCPI_Satisfying_v3_2026-12-01",
    subject_id: "5e9d0c00-0000-4000-8000-000000000003",
    to_label: "winner",
  },
  {
    changed_on: "2026-12-11",
    from_label: "winner",
    level: "campaign",
    name: "SM_IOS_US_ROAS_UGC-Face_v1_2026-10-22",
    subject_id: "5e9d0c00-0000-4000-8000-000000000004",
    to_label: "fatigued",
  },
  {
    changed_on: "2026-12-10",
    from_label: null,
    level: "campaign",
    name: "BJ_AND_T1_tCPI_ASMR_v4_2026-12-10",
    subject_id: "5e9d0c00-0000-4000-8000-000000000013",
    to_label: "learning",
  },
];

const PLATFORM_SHARES: readonly (readonly [string, number])[] = [
  ["meta", 0.46],
  ["google", 0.27],
  ["tiktok", 0.27],
];

export interface OverviewQuery {
  app: string | null;
  os: string | null;
  from: string;
  to: string;
}

const isPendingScenario = (query: OverviewQuery): boolean =>
  query.os === "ios" && APPS.some((app) => app.id === query.app && app.bundle_id === PENDING_APP);

const jitter = (index: number): number => {
  const x = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};

const parseDay = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

const buildDaily = (from: string, to: string): Schemas["OverviewDailyPoint"][] => {
  const start = parseDay(from);
  const end = parseDay(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const days = Math.round((end - start) / DAY_MS) + 1;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
    const noise = jitter(index);
    const wave = Math.round(Math.sin(index / 3) * 900 + noise * 1200);
    const spend = 11000 + index * 120 + wave;
    const roas = 0.42 + Math.sin(index / 4) * 0.03 + noise * 0.025;
    return {
      date,
      spend: spend.toFixed(4),
      roas_d7: metric(index >= days - IMMATURE_COHORT_DAYS ? null : roas.toFixed(4)),
    };
  });
};

const splitByPlatform = (kpis: Schemas["OverviewKpis"]): Schemas["PlatformSpend"][] =>
  PLATFORM_SHARES.map(([platform, share]) => ({ platform, spend: (Number(kpis.spend) * share).toFixed(4) }));

export const buildOverview = (query: OverviewQuery): Schemas["Overview"] => {
  const kpis = isPendingScenario(query) ? PENDING_KPIS : DEFAULT_KPIS;
  return {
    kpis,
    daily: buildDaily(query.from, query.to),
    by_platform: splitByPlatform(kpis),
    recent_label_changes: LABEL_CHANGES,
  };
};
