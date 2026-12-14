import { resolveAttributeValue, type AttributeCatalog, type CreativeAttribute } from "@adintel/shared";

import type { AiAttributeWrite, ConfidenceBand } from "./types";

// Spec 12: at or above 0.9 the value is applied, from 0.7 up to 0.9 it waits for an operator, below 0.7 it is dropped.
// Compared in thousandths because creative_attributes.confidence is numeric(4, 3).
export const APPLY_MIN_THOUSANDTHS = 900;
export const QUEUE_MIN_THOUSANDTHS = 700;

export interface ModelAttribute {
  attribute: CreativeAttribute;
  value: string;
  confidence: number;
}

export interface PolicyResult {
  rows: AiAttributeWrite[];
  applied: number;
  queued: number;
  discarded: number;
}

export function confidenceThousandths(confidence: number): number | null {
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
  return Math.round(confidence * 1000);
}

export function bandOf(thousandths: number): ConfidenceBand {
  if (thousandths >= APPLY_MIN_THOUSANDTHS) return "applied";
  return thousandths >= QUEUE_MIN_THOUSANDTHS ? "queued" : "discarded";
}

function formatThousandths(thousandths: number): string {
  return (thousandths / 1000).toFixed(3);
}

// Applies the confidence bands to what the model returned. Anything outside the asked attributes, repeated, outside the
// admin catalog or with an unusable confidence counts as discarded, so a bad answer never reaches creative_attributes.
export function applyConfidencePolicy(
  items: readonly ModelAttribute[],
  wanted: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
): PolicyResult {
  const asked = new Set<CreativeAttribute>(wanted);
  const seen = new Set<CreativeAttribute>();
  const result: PolicyResult = { rows: [], applied: 0, queued: 0, discarded: 0 };
  for (const item of items) {
    const thousandths = confidenceThousandths(item.confidence);
    const resolved = resolveAttributeValue(item.attribute, item.value.trim(), catalog);
    const usable = asked.has(item.attribute) && !seen.has(item.attribute) && thousandths !== null && resolved.ok;
    if (!usable) {
      result.discarded += 1;
      continue;
    }
    seen.add(item.attribute);
    const band = bandOf(thousandths);
    if (band === "discarded") {
      result.discarded += 1;
      continue;
    }
    result[band] += 1;
    result.rows.push({ attribute: item.attribute, value: resolved.value, confidence: formatThousandths(thousandths) });
  }
  return result;
}
