import type { Schemas } from "../../api/client";

export type AttributePerformance = Schemas["AttributePerformance"];
export type AttributePerformanceRow = Schemas["AttributePerformanceRow"];
export type AttributeFigures = Schemas["AttributeFigures"];
export type WinningPattern = Schemas["WinningPattern"];
export type WinningAttribute = Schemas["WinningAttribute"];
export type WinningValue = Schemas["WinningValue"];
export type RankingMetric = Schemas["RankingMetric"];
export type HookSpread = Schemas["HookSpread"];
type Metric = Schemas["Metric"];

export const UNKNOWN_VALUE = "unknown";
export const HOOK_ATTRIBUTE = "hook_seconds";
export const HOOK_BANDS: readonly string[] = ["0-1", "1-2", "2-3", "3-5", "5+"];
export const RANKING_METRICS: readonly RankingMetric[] = ["roas", "spend", "ipm", "ctr", "hook_rate"];
export const DEFAULT_RANKING: RankingMetric = "roas";
export const DEFAULT_MIN_SPEND = 100;

export const ATTRIBUTE_ORDER: readonly string[] = [
  "format",
  "concept",
  "hook_type",
  "hook_seconds",
  "character",
  "opening_visual",
  "pace_bucket",
  "cta",
  "aspect_ratio",
  "audience",
  "proof",
];

const GOOD_RATIO = 1.1;
const BAD_RATIO = 0.9;

export type Tone = "good" | "bad" | "flat";

export const metricNumber = (metric: Metric | null | undefined): number | null => {
  if (metric === null || metric === undefined || metric.pending || metric.value === null) return null;
  const value = Number(metric.value);
  return Number.isFinite(value) ? value : null;
};

export const decimal = (value: string | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export const ratioToBaseline = (value: number | null, baseline: number | null): number | null =>
  value === null || baseline === null || baseline <= 0 ? null : value / baseline;

export const toneOf = (ratio: number | null): Tone => {
  if (ratio === null) return "flat";
  if (ratio >= GOOD_RATIO) return "good";
  if (ratio <= BAD_RATIO) return "bad";
  return "flat";
};

export const formatMultiplier = (ratio: number): string => `×${ratio.toFixed(2)}`;

export const hookBandOf = (raw: string): string | null => {
  const seconds = Number(raw.trim());
  if (raw.trim() === "" || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 1) return "0-1";
  if (seconds < 2) return "1-2";
  if (seconds < 3) return "2-3";
  if (seconds < 5) return "3-5";
  return "5+";
};

export const performanceValueOf = (attribute: string, value: string): string =>
  attribute === HOOK_ATTRIBUTE ? (hookBandOf(value) ?? value) : value;

export const humanizeSlug = (slug: string): string => {
  const spaced = slug.replaceAll("_", " ").trim();
  return spaced === "" ? slug : spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const rowsOfAttribute = (
  items: readonly AttributePerformanceRow[],
  attribute: string,
): AttributePerformanceRow[] => items.filter((row) => row.attribute === attribute);

export const findRow = (
  items: readonly AttributePerformanceRow[],
  attribute: string,
  value: string,
): AttributePerformanceRow | undefined =>
  items.find((row) => row.attribute === attribute && row.value === performanceValueOf(attribute, value));

export const orderValues = <T extends { value: string }>(
  attribute: string,
  rows: readonly T[],
  spendOf: (row: T) => number,
): T[] => {
  const known = rows.filter((row) => row.value !== UNKNOWN_VALUE);
  const unknown = rows.filter((row) => row.value === UNKNOWN_VALUE);
  const sorted =
    attribute === HOOK_ATTRIBUTE
      ? [...known].sort((a, b) => HOOK_BANDS.indexOf(a.value) - HOOK_BANDS.indexOf(b.value))
      : [...known].sort((a, b) => spendOf(b) - spendOf(a));
  return [...sorted, ...unknown];
};

export const typicalValueOf = (pattern: WinningPattern | undefined, attribute: string): string | null => {
  if (pattern?.status !== "ready") return null;
  return pattern.attributes.find((entry) => entry.attribute === attribute)?.typical ?? null;
};

export interface PerformanceScopeInput {
  filterApp: string;
  filterOs: Schemas["Os"] | "all";
  campaigns: readonly Pick<Schemas["CreativeCampaign"], "app_id" | "os" | "spend" | "app_name">[];
}

export interface DetailScope {
  appId: string;
  os: Schemas["Os"] | null;
  appName: string | null;
}

type ScopeCampaign = PerformanceScopeInput["campaigns"][number];

const highestSpend = (campaigns: readonly ScopeCampaign[]): ScopeCampaign | null =>
  campaigns.reduce<ScopeCampaign | null>(
    (best, campaign) => (best === null || Number(campaign.spend) > Number(best.spend) ? campaign : best),
    null,
  );

export const pickDetailScope = ({ filterApp, filterOs, campaigns }: PerformanceScopeInput): DetailScope | null => {
  const inApp = filterApp === "all" ? campaigns : campaigns.filter((campaign) => campaign.app_id === filterApp);
  const inOs = filterOs === "all" ? inApp : inApp.filter((campaign) => campaign.os === filterOs);
  const top = highestSpend(inOs.length > 0 ? inOs : inApp);
  if (top !== null) return { appId: top.app_id, os: top.os, appName: top.app_name };
  if (filterApp === "all") return null;
  return { appId: filterApp, os: filterOs === "all" ? null : filterOs, appName: null };
};

export const totalRoas = (data: AttributePerformance | undefined): number | null => metricNumber(data?.total.roas);
