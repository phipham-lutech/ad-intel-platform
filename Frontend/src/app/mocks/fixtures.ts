import type { Schemas } from "../../api/client";

type AppKey = "blockjewel" | "sortmaster" | "fitplan";
type Os = Schemas["Os"];
type GateStatusValue = "pass" | "fail" | "na";

const APP_DEFINITIONS: Record<
  AppKey,
  {
    id: string;
    storeId: string;
    name: string;
    monetization: Schemas["App"]["monetization"];
    adAccounts: Schemas["AppAdAccount"][];
  }
> = {
  blockjewel: {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11",
    storeId: "com.lutech.blockjewel",
    name: "Block Jewel Puzzle",
    monetization: "hybrid",
    adAccounts: [
      {
        id: "5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e1001",
        platform: "meta",
        external_id: "act_1234567890",
        name: "LT Games VN 01",
        is_tracked: true,
        campaign_count: 14,
      },
      {
        id: "5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e1003",
        platform: "google",
        external_id: "123-456-7890",
        name: "Block Jewel UAC",
        is_tracked: true,
        campaign_count: 6,
      },
      {
        id: "5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e1002",
        platform: "meta",
        external_id: "act_9876543210",
        name: "LT Games SEA 02",
        is_tracked: false,
        campaign_count: 3,
      },
    ],
  },
  sortmaster: {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b12",
    storeId: "com.lutech.sortmaster",
    name: "Sort Master 3D",
    monetization: "iaa",
    adAccounts: [
      {
        id: "5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e1001",
        platform: "meta",
        external_id: "act_1234567890",
        name: "LT Games VN 01",
        is_tracked: true,
        campaign_count: 9,
      },
    ],
  },
  fitplan: {
    id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13",
    storeId: "com.lutech.fitplan",
    name: "FitPlan: Home Workout",
    monetization: "sub",
    adAccounts: [],
  },
};

export const APPS: Schemas["App"][] = Object.values(APP_DEFINITIONS).map((app) => ({
  id: app.id,
  store_id: app.storeId,
  name: app.name,
  os: "android",
  monetization: app.monetization,
  cohort_primary_age: "d7",
  adjust_app_token: null,
  adjust_token_source: null,
  campaign_count: app.adAccounts.reduce((sum, account) => sum + account.campaign_count, 0),
  ad_accounts: app.adAccounts,
}));

type GateTuple = [GateStatusValue, GateStatusValue, GateStatusValue, GateStatusValue, GateStatusValue];

const GATE_IDS = ["g1_days", "g2_spend", "g3_installs", "g4_trust", "g5_stability"] as const;
const GATE_THRESHOLDS = ["7", "2500", "400", "82", "68"] as const;

const ALL_PASS: GateTuple = ["pass", "pass", "pass", "pass", "pass"];

const money = (value: string): string => Number(value).toFixed(4);

const metric = (value: string | null): Schemas["Metric"] =>
  value === null ? { pending: true, value: null } : { pending: false, value };

const buildGates = (
  status: GateTuple,
  observed: readonly [string, string, string, string, string],
): Schemas["GateResult"][] =>
  GATE_IDS.map((gate, index) => ({
    gate,
    passed: status[index] === "pass",
    observed: status[index] === "na" ? null : (observed[index] ?? null),
    threshold: GATE_THRESHOLDS[index] ?? null,
  }));

interface Seed {
  id: string;
  name: string;
  app: AppKey;
  os: Os;
  platform: string;
  label: Schemas["Label"];
  platformOnly?: boolean;
  activeDays: number;
  spend: string;
  installs: string | null;
  cpi: string | null;
  roasD7: string | null;
  score: number | null;
  gates: GateTuple;
  dataTrust: number;
}

const SEEDS: Seed[] = [
  {
    id: "c01",
    name: "BJ_AND_US_ROAS_Fail-Hook_v2_2026-11-04",
    app: "blockjewel",
    os: "android",
    platform: "meta",
    label: "winner",
    activeDays: 38,
    spend: "41820.50",
    installs: "29110",
    cpi: "1.44",
    roasD7: "0.8310",
    score: 91,
    gates: ALL_PASS,
    dataTrust: 96,
  },
  {
    id: "c02",
    name: "BJ_IOS_US_AEO_ASMR_v1_2026-11-12_broad-lookalike-1pct-payers",
    app: "blockjewel",
    os: "ios",
    platform: "meta",
    label: "candidate",
    activeDays: 21,
    spend: "18240.00",
    installs: "5120",
    cpi: "3.56",
    roasD7: "0.6120",
    score: 78,
    gates: ["pass", "pass", "pass", "pass", "fail"],
    dataTrust: 88,
  },
  {
    id: "c03",
    name: "SM_AND_T1_tCPI_Satisfying_v3_2026-12-01",
    app: "sortmaster",
    os: "android",
    platform: "tiktok",
    label: "winner",
    activeDays: 12,
    spend: "27660.20",
    installs: "31840",
    cpi: "0.87",
    roasD7: "0.7740",
    score: 88,
    gates: ALL_PASS,
    dataTrust: 94,
  },
  {
    id: "c04",
    name: "SM_IOS_US_ROAS_UGC-Face_v1_2026-10-22",
    app: "sortmaster",
    os: "ios",
    platform: "tiktok",
    label: "fatigued",
    activeDays: 49,
    spend: "36410.75",
    installs: "10230",
    cpi: "3.56",
    roasD7: "0.4210",
    score: 64,
    gates: ["pass", "pass", "pass", "pass", "fail"],
    dataTrust: 90,
  },
  {
    id: "c05",
    name: "FP_AND_BR_MAI_Before-After_v2_2026-12-05",
    app: "fitplan",
    os: "android",
    platform: "google",
    label: "learning",
    activeDays: 4,
    spend: "840.10",
    installs: null,
    cpi: null,
    roasD7: null,
    score: null,
    gates: ["fail", "fail", "na", "fail", "na"],
    dataTrust: 71,
  },
  {
    id: "c06",
    name: "FP_IOS_US_ROAS_Challenge_v1_2026-12-08",
    app: "fitplan",
    os: "ios",
    platform: "meta",
    label: "learning",
    activeDays: 5,
    spend: "1260.00",
    installs: "0",
    cpi: null,
    roasD7: "0.0000",
    score: 41,
    gates: ["fail", "fail", "fail", "pass", "na"],
    dataTrust: 83,
  },
  {
    id: "c07",
    name: "BJ_AND_JP_ROAS_Tutorial_v3_2026-10-30",
    app: "blockjewel",
    os: "android",
    platform: "google",
    label: "underperform",
    activeDays: 44,
    spend: "22150.00",
    installs: "6140",
    cpi: "3.61",
    roasD7: "0.1980",
    score: 29,
    gates: ["pass", "pass", "pass", "fail", "fail"],
    dataTrust: 76,
  },
  {
    id: "c08",
    name: "SM_AND_DE_AEO_Challenge_v2_2026-11-19",
    app: "sortmaster",
    os: "android",
    platform: "meta",
    label: "candidate",
    platformOnly: true,
    activeDays: 24,
    spend: "15980.40",
    installs: "11860",
    cpi: "1.35",
    roasD7: "0.5630",
    score: 76,
    gates: ["pass", "pass", "pass", "fail", "pass"],
    dataTrust: 81,
  },
  {
    id: "c09",
    name: "FP_AND_VN_tCPI_UGC-Face_v1_2026-11-25",
    app: "fitplan",
    os: "android",
    platform: "tiktok",
    label: "candidate",
    activeDays: 18,
    spend: "9210.00",
    installs: "13400",
    cpi: "0.69",
    roasD7: "0.5120",
    score: 73,
    gates: ["pass", "pass", "pass", "pass", "fail"],
    dataTrust: 92,
  },
  {
    id: "c10",
    name: "BJ_IOS_BR_ROAS_Satisfying_v2_2026-12-02",
    app: "blockjewel",
    os: "ios",
    platform: "tiktok",
    label: "underperform",
    activeDays: 11,
    spend: "6420.30",
    installs: "1980",
    cpi: "3.24",
    roasD7: "0.2240",
    score: 33,
    gates: ["pass", "pass", "pass", "pass", "fail"],
    dataTrust: 85,
  },
  {
    id: "c11",
    name: "SM_IOS_JP_MAI_Fail-Hook_v1_2026-12-09",
    app: "sortmaster",
    os: "ios",
    platform: "google",
    label: "learning",
    activeDays: 3,
    spend: "310.00",
    installs: null,
    cpi: null,
    roasD7: null,
    score: null,
    gates: ["fail", "fail", "na", "fail", "na"],
    dataTrust: 64,
  },
  {
    id: "c12",
    name: "FP_IOS_DE_AEO_Tutorial_v2_2026-11-08",
    app: "fitplan",
    os: "ios",
    platform: "tiktok",
    label: "winner",
    activeDays: 33,
    spend: "30870.90",
    installs: "9040",
    cpi: "3.41",
    roasD7: "0.7120",
    score: 86,
    gates: ALL_PASS,
    dataTrust: 95,
  },
  {
    id: "c13",
    name: "BJ_AND_T1_tCPI_ASMR_v4_2026-12-10",
    app: "blockjewel",
    os: "android",
    platform: "tiktok",
    label: "learning",
    activeDays: 2,
    spend: "190.40",
    installs: "212",
    cpi: "0.90",
    roasD7: null,
    score: null,
    gates: ["fail", "fail", "fail", "pass", "na"],
    dataTrust: 97,
  },
  {
    id: "c14",
    name: "SM_AND_WW_ROAS_Satisfying_v3_2026-11-27",
    app: "sortmaster",
    os: "android",
    platform: "meta",
    label: "fatigued",
    activeDays: 16,
    spend: "19740.00",
    installs: "15110",
    cpi: "1.31",
    roasD7: "0.4390",
    score: 62,
    gates: ["pass", "pass", "pass", "pass", "fail"],
    dataTrust: 89,
  },
];

const LABEL_MOMENTUM: Record<Schemas["Label"], number> = {
  winner: 100,
  candidate: 67,
  learning: 33,
  fatigued: 0,
  underperform: 0,
};

const opportunityOf = (seed: Seed): string | null => {
  if (seed.score === null) return null;
  const headroom = Math.max(0, 100 - Math.min(100, Number(seed.spend) / 450));
  return (0.5 * seed.score + 0.3 * headroom + 0.2 * LABEL_MOMENTUM[seed.label]).toFixed(2);
};

export const CAMPAIGNS: Schemas["CampaignRow"][] = SEEDS.map((seed) => ({
  id: `5e9d0c00-0000-4000-8000-0000000000${seed.id.slice(1)}`,
  name: seed.name,
  platform: seed.platform,
  os: seed.os,
  app_id: APP_DEFINITIONS[seed.app].id,
  app_name: APP_DEFINITIONS[seed.app].name,
  spend: money(seed.spend),
  cpi: metric(seed.cpi),
  roas_d7: metric(seed.roasD7),
  score: seed.score === null ? null : seed.score.toFixed(2),
  opportunity: opportunityOf(seed),
  gates: buildGates(seed.gates, [
    String(seed.activeDays),
    money(seed.spend),
    seed.installs ?? "0",
    String(seed.dataTrust),
    seed.gates[4] === "pass" ? "81" : "52",
  ]),
  label: seed.label,
  platform_only: seed.platformOnly ?? false,
}));
