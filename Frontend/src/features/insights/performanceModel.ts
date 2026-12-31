import {
  ATTRIBUTE_ORDER,
  decimal,
  HOOK_ATTRIBUTE,
  metricNumber,
  orderValues,
  rowsOfAttribute,
  UNKNOWN_VALUE,
} from "../attribute-intel/model";

import type { DataTableSort } from "../../components/DataTable";
import type { AttributeFigures, AttributePerformanceRow } from "../attribute-intel/model";

export type PerformanceSortKey = "creatives" | "spend" | "roas" | "cpi" | "ipm" | "ctr" | "hook_rate";

export const PERFORMANCE_SORT_KEYS: readonly PerformanceSortKey[] = [
  "creatives",
  "spend",
  "roas",
  "cpi",
  "ipm",
  "ctr",
  "hook_rate",
];

export const DEFAULT_ATTRIBUTE = "hook_type";
export const MOSTLY_KNOWN_FROM = 0.5;
export const TOTAL_VALUE = "__total__";
export const DEFAULT_PERFORMANCE_SORT: DataTableSort = { columnId: "spend", direction: "desc" };

export const defaultSortFor = (attribute: string): DataTableSort | null =>
  attribute === HOOK_ATTRIBUTE ? null : DEFAULT_PERFORMANCE_SORT;

const sortValueOf = (row: AttributePerformanceRow, key: PerformanceSortKey): number | null => {
  switch (key) {
    case "creatives":
      return row.creatives;
    case "spend":
      return Number(row.spend_usd);
    case "roas":
      return metricNumber(row.roas);
    case "cpi":
      return metricNumber(row.cpi);
    case "ipm":
      return metricNumber(row.ipm);
    case "ctr":
      return metricNumber(row.ctr);
    case "hook_rate":
      return metricNumber(row.hook_rate);
  }
};

const isSortKey = (columnId: string): columnId is PerformanceSortKey =>
  PERFORMANCE_SORT_KEYS.some((key) => key === columnId);

export const arrangeRows = (
  attribute: string,
  rows: readonly AttributePerformanceRow[],
  sort: DataTableSort | null,
): AttributePerformanceRow[] => {
  if (sort === null || !isSortKey(sort.columnId)) {
    return orderValues(attribute, rows, (row) => Number(row.spend_usd));
  }
  const key = sort.columnId;
  const factor = sort.direction === "asc" ? 1 : -1;
  const known = rows
    .filter((row) => row.value !== UNKNOWN_VALUE)
    .sort((a, b) => {
      const left = sortValueOf(a, key);
      const right = sortValueOf(b, key);
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      return (left - right) * factor;
    });
  return [...known, ...rows.filter((row) => row.value === UNKNOWN_VALUE)];
};

export const totalRowOf = (attribute: string, total: AttributeFigures): AttributePerformanceRow => ({
  ...total,
  attribute,
  value: TOTAL_VALUE,
});

export const isAllUnknown = (rows: readonly AttributePerformanceRow[]): boolean =>
  rows.length > 0 && rows.every((row) => row.value === UNKNOWN_VALUE);

// Share of the scope's Spend that sits in a known value; null when there is no Spend to share.
export const knownShareOf = (rows: readonly AttributePerformanceRow[]): number | null => {
  const shares = rows.map((row) => ({ value: row.value, share: decimal(row.spend_share) }));
  if (shares.length === 0 || shares.some((row) => row.share === null)) return null;
  if (shares.every((row) => row.value !== UNKNOWN_VALUE)) return 1;
  return shares.reduce((sum, row) => (row.value === UNKNOWN_VALUE ? sum : sum + (row.share ?? 0)), 0);
};

export interface KnownAttribute {
  attribute: string;
  known: number;
}

export const bestKnownAttribute = (items: readonly AttributePerformanceRow[]): KnownAttribute | null =>
  ATTRIBUTE_ORDER.reduce<KnownAttribute | null>((best, attribute) => {
    const known = knownShareOf(rowsOfAttribute(items, attribute)) ?? 0;
    return known > (best?.known ?? 0) ? { attribute, known } : best;
  }, null);

export const openingAttribute = (items: readonly AttributePerformanceRow[]): string =>
  isAllUnknown(rowsOfAttribute(items, DEFAULT_ATTRIBUTE))
    ? (bestKnownAttribute(items)?.attribute ?? DEFAULT_ATTRIBUTE)
    : DEFAULT_ATTRIBUTE;

// Rounding must not turn a small share into 0% or an almost complete one into 100%.
export const shareText = (share: number | null): string => {
  if (share === null) return "—";
  if (share <= 0) return "0%";
  if (share < 0.01) return "<1%";
  if (share >= 0.9999) return "100%";
  return `${String(Math.min(99, Math.round(share * 100)))}%`;
};
