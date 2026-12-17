import { HOOK_ATTRIBUTE, metricNumber, orderValues, UNKNOWN_VALUE } from "../attribute-intel/model";

import type { DataTableSort } from "../../components/DataTable";
import type { AttributePerformanceRow } from "../attribute-intel/model";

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
export const UNKNOWN_HEAVY_SHARE = 0.5;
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

export const unknownShareOf = (rows: readonly AttributePerformanceRow[]): number => {
  const unknown = rows.find((row) => row.value === UNKNOWN_VALUE);
  return unknown === undefined ? 0 : Number(unknown.spend_share ?? 0);
};
