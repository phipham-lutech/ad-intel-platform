import type { Schemas } from "../../../api/client";

export const ATTRIBUTES = [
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
] as const;

export interface FieldRow {
  key: number;
  attribute: string;
  position: string;
}

export type FieldErrorCode = "duplicateAttribute" | "position" | "duplicatePosition";

export interface NamingFormErrors {
  separator: boolean;
  noFields: boolean;
  rows: Record<number, FieldErrorCode>;
}

const POSITION_PATTERN = /^\d+$/;

export const validateNaming = (separator: string, rows: readonly FieldRow[]): NamingFormErrors => {
  const result: NamingFormErrors = { separator: separator === "", noFields: rows.length === 0, rows: {} };
  const attributes = new Set<string>();
  const positions = new Set<number>();
  for (const row of rows) {
    if (!POSITION_PATTERN.test(row.position.trim())) {
      result.rows[row.key] = "position";
      continue;
    }
    const position = Number(row.position.trim());
    if (attributes.has(row.attribute)) result.rows[row.key] = "duplicateAttribute";
    else if (positions.has(position)) result.rows[row.key] = "duplicatePosition";
    attributes.add(row.attribute);
    positions.add(position);
  }
  return result;
};

export const hasNamingErrors = (errors: NamingFormErrors): boolean =>
  errors.separator || errors.noFields || Object.keys(errors.rows).length > 0;

export const toFields = (rows: readonly FieldRow[]): Schemas["NamingField"][] =>
  rows
    .map((row) => ({ attribute: row.attribute, position: Number(row.position.trim()) }))
    .sort((a, b) => a.position - b.position);

export const exampleName = (separator: string, rows: readonly FieldRow[]): string => {
  const slots = new Map<number, string>();
  for (const row of rows) {
    if (POSITION_PATTERN.test(row.position.trim())) slots.set(Number(row.position.trim()), row.attribute);
  }
  if (slots.size === 0 || separator === "") return "";
  const last = Math.max(...slots.keys());
  return Array.from({ length: last + 1 }, (_, index) => slots.get(index) ?? "*").join(separator);
};
