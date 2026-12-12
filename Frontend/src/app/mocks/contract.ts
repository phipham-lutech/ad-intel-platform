export type Os = "android" | "ios";
export type Platform = "meta" | "google" | "tiktok";
export type LabelValue = "winner" | "candidate" | "learning" | "fatigued" | "underperform";
export type GateKeyValue = "days" | "spend" | "installs" | "trust" | "stability";
export type GateStatusValue = "pass" | "fail" | "na";

export interface ErrorResponse {
  code: string;
  params?: Record<string, string | number>;
}

export interface MeResponse {
  name: string;
  role: "viewer" | "operator" | "admin";
}

export interface AppSummary {
  id: string;
  name: string;
}

export interface AppsResponse {
  apps: AppSummary[];
}

export type KpiKey = "spend" | "installs" | "cpi" | "roasD7" | "winners" | "dataTrust";

export interface OverviewKpi {
  key: KpiKey;
  value: string | null;
  deltaPct: string | null;
}

export interface OverviewPoint {
  date: string;
  spend: string;
  roasD7: string | null;
}

export interface OverviewResponse {
  kpis: OverviewKpi[];
  series: OverviewPoint[];
  dataAsOf: string;
}

export interface GateResultDto {
  key: GateKeyValue;
  status: GateStatusValue;
  actual: string | null;
  threshold: string | null;
}

export interface CampaignRowDto {
  id: string;
  name: string;
  appId: string;
  os: Os;
  platform: Platform;
  label: LabelValue;
  activeDays: number;
  spend: string;
  installs: string | null;
  cpi: string | null;
  roasD7: string | null;
  linkCtr: string;
  score: number | null;
  gates: GateResultDto[];
  dataTrust: number;
}

export type CampaignSortKey = "spend" | "installs" | "cpi" | "roasD7" | "linkCtr" | "score" | "dataTrust";

export interface CampaignListResponse {
  rows: CampaignRowDto[];
  total: number;
  labelCounts: Record<LabelValue, number>;
  nextCursor: string | null;
}
