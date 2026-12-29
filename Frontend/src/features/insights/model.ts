import { DEFAULT_FILTERS } from "../../components/filters";

import type { Schemas } from "../../api/client";
import type { FilterState } from "../../components/filters";

export type Insight = Schemas["Insight"];
export type InsightStatus = Schemas["InsightStatus"];
export type LiftRow = Schemas["LiftRow"];
export type LiftBasis = Schemas["LiftBasis"];

export const INSIGHT_STATUSES: readonly InsightStatus[] = ["proposed", "confirmed", "retired"];
export const LIFT_BASES: readonly LiftBasis[] = ["mmp", "platform_only"];

export const LIFT_ATTRIBUTES: readonly string[] = [
  "format",
  "concept",
  "hook_type",
  "hook_seconds",
  "opening_visual",
  "pace_bucket",
  "cta",
  "aspect_ratio",
  "audience",
  "proof",
  "character",
];

export const PAGE_SIZE = 20;

export type CiVerdict = "above" | "below" | "overlap";

export type LiftSortKey = "attribute" | "lift" | "win_rate_with" | "with_n" | "ci_low";

export interface LiftSort {
  key: LiftSortKey;
  direction: "asc" | "desc";
}

export const DEFAULT_LIFT_SORT: LiftSort = { key: "lift", direction: "desc" };

export const LIFT_SORT_KEYS: readonly LiftSortKey[] = ["attribute", "lift", "win_rate_with", "with_n", "ci_low"];

export const toLiftSortKey = (value: string): LiftSortKey | null => LIFT_SORT_KEYS.find((key) => key === value) ?? null;

const NEUTRAL_LIFT = 1;

export const parseDecimal = (value: string): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

export const ciVerdict = (row: Pick<LiftRow, "ci_low" | "ci_high">): CiVerdict => {
  const low = parseDecimal(row.ci_low);
  const high = parseDecimal(row.ci_high);
  if (low > NEUTRAL_LIFT) return "above";
  if (high < NEUTRAL_LIFT) return "below";
  return "overlap";
};

export const formatLift = (value: string): string => {
  const parsed = parseDecimal(value);
  return Number.isNaN(parsed) ? "–" : parsed.toFixed(2);
};

export const formatLiftProse = (value: string): string => formatLift(value).replace(".", ",");

export const matchesFilters = (insight: Insight, filters: FilterState): boolean => {
  const { app_id: appId, os, platform } = insight.scope;
  if (filters.app !== DEFAULT_FILTERS.app && appId !== null && appId !== filters.app) return false;
  if (filters.os !== DEFAULT_FILTERS.os && os !== null && os !== filters.os) return false;
  if (filters.platform !== DEFAULT_FILTERS.platform && platform !== null && platform !== filters.platform) return false;
  return true;
};

export const countByStatus = (insights: readonly Insight[]): Record<InsightStatus, number> => {
  const counts: Record<InsightStatus, number> = { proposed: 0, confirmed: 0, retired: 0 };
  for (const insight of insights) counts[insight.status] += 1;
  return counts;
};

export const byStatus = (insights: readonly Insight[], status: InsightStatus): Insight[] =>
  insights.filter((insight) => insight.status === status);

export interface InsightSubject {
  attribute: string;
  value: string;
  lift: string;
}

const readText = (value: unknown): string | null => {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
};

export const insightSubject = (insight: Insight): InsightSubject | null => {
  const attribute = readText(insight.params["attribute"]);
  const value = readText(insight.params["value"]);
  if (attribute === null || value === null) return null;
  return { attribute, value, lift: readText(insight.params["lift"]) ?? "" };
};

// The row that carries the statement's own attribute and value; any other evidence row would show a different Lift.
export const evidenceOf = (insight: Insight, rows: readonly LiftRow[]): LiftRow | null => {
  const subject = insightSubject(insight);
  if (subject === null) return null;
  const wanted = new Set(insight.evidence_lift_ids);
  return (
    rows.find((row) => wanted.has(row.id) && row.attribute === subject.attribute && row.value === subject.value) ?? null
  );
};

const sortValue = (row: LiftRow, key: LiftSortKey): string | number => {
  switch (key) {
    case "attribute":
      return `${row.attribute}\u0000${row.value}`;
    case "lift":
      return parseDecimal(row.lift);
    case "win_rate_with":
      return parseDecimal(row.win_rate_with);
    case "with_n":
      return row.with_n;
    case "ci_low":
      return parseDecimal(row.ci_low);
  }
};

const isMissing = (value: string | number): boolean => typeof value === "number" && Number.isNaN(value);

const compareValues = (left: string | number, right: string | number): number => {
  if (typeof left === "string" || typeof right === "string") return String(left).localeCompare(String(right));
  return left - right;
};

export const sortLiftRows = (rows: readonly LiftRow[], sort: LiftSort): LiftRow[] => {
  const factor = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (isMissing(left) || isMissing(right)) return Number(isMissing(left)) - Number(isMissing(right));
    return compareValues(left, right) * factor;
  });
};

export interface PageSlice<T> {
  items: T[];
  from: number;
  to: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

export const paginate = <T>(rows: readonly T[], page: number, size: number = PAGE_SIZE): PageSlice<T> => {
  const lastPage = Math.max(Math.ceil(rows.length / size) - 1, 0);
  const current = Math.min(Math.max(page, 0), lastPage);
  const start = current * size;
  const items = rows.slice(start, start + size);
  return {
    items,
    from: items.length === 0 ? 0 : start + 1,
    to: start + items.length,
    total: rows.length,
    hasPrevious: current > 0,
    hasNext: current < lastPage,
  };
};

export const ciScaleMax = (rows: readonly LiftRow[]): number => {
  const highest = rows.reduce((max, row) => {
    const high = parseDecimal(row.ci_high);
    return Number.isFinite(high) && high > max ? high : max;
  }, 2);
  return Math.ceil(highest * 2) / 2;
};

export const formatDay = (iso: string): string => {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "–";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(instant);
};
