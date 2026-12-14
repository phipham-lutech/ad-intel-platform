import { createHash } from "node:crypto";

import { decimalFromString } from "@adintel/llm-gateway";

import type { LiftDirection, LiftKey, LiftRow } from "./types";

// Fixed namespace of the ids derived for lift_results rows (they have a composite key and no id column).
const LIFT_ID_NAMESPACE = "b5a0e5f2-3c3e-4d57-9b0f-6a1c2d7e8f90";

// Compares a non-negative decimal string with 1 without going through floating point.
export function compareToOne(value: string): -1 | 0 | 1 {
  const decimal = decimalFromString(value);
  if (decimal === null) throw new RangeError(`not a decimal: ${value}`);
  const one = 10n ** BigInt(decimal.scale);
  if (decimal.units === one) return 0;
  return decimal.units > one ? 1 : -1;
}

// "outperforms" when the whole interval is above 1, "underperforms" when it is below 1; null when the interval
// contains 1, when the Lift is undefined (nothing won without the value), or when a bound is open on the side that
// would have to decide it.
export function directionOf(row: Pick<LiftRow, "lift" | "ciLow" | "ciHigh">): LiftDirection | null {
  if (row.lift === null) return null;
  if (row.ciLow !== null && compareToOne(row.ciLow) > 0) return "outperforms";
  if (row.ciHigh !== null && compareToOne(row.ciHigh) < 0) return "underperforms";
  return null;
}

// Ranks notable Lifts of either direction on one scale: how far the interval stays away from 1 (a ratio, so 2x above
// and 2x below weigh the same). Only used to order candidates, never shown.
export function strengthOf(row: LiftRow, direction: LiftDirection): number {
  if (direction === "outperforms") return Number(row.ciLow);
  const high = Number(row.ciHigh);
  return high > 0 ? 1 / high : Number.POSITIVE_INFINITY;
}

export function liftKeyOf(row: LiftKey): LiftKey {
  const { basis, appId, os, platformCode, cohortAge, attribute, value } = row;
  return { basis, appId, os, platformCode, cohortAge, attribute, value };
}

export function liftKeyText(key: LiftKey): string {
  return [key.basis, key.appId, key.os, key.platformCode, key.cohortAge, key.attribute, key.value].join("|");
}

// Which statement an Insight makes, ignoring the cohort age: the same finding seen at D7 and D14 is one Insight.
export function coverageKey(parts: {
  appId: string;
  os: string;
  platform: string;
  basis: string;
  attribute: string;
  value: string;
  direction: LiftDirection;
}): string {
  return [parts.appId, parts.os, parts.platform, parts.basis, parts.attribute, parts.value, parts.direction].join("|");
}

export function coverageKeyOfRow(row: LiftRow, direction: LiftDirection): string {
  return coverageKey({
    appId: row.appId,
    os: row.os,
    platform: row.platformCode,
    basis: row.basis,
    attribute: row.attribute,
    value: row.value,
    direction,
  });
}

// UUID v5 of the full primary key of the lift_results row. Stable, so the id an Insight cites today is the id the row
// has when read again later.
export function liftRowId(row: LiftRow): string {
  const name = [row.computedOn, liftKeyText(row)].join("|");
  const namespace = Buffer.from(LIFT_ID_NAMESPACE.replaceAll("-", ""), "hex");
  const hash = createHash("sha1").update(namespace).update(name, "utf8").digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
