import { resolveAttributeValue, type AttributeCatalog, type CreativeAttribute } from "@adintel/shared";

import { thumbnailEvidence, validEvidence, type ModelEvidence } from "./video-facts";

import type { AiAttributeWrite, ConfidenceBand } from "./types";

// Spec 12: at or above 0.9 the value is applied, from 0.7 up to 0.9 it waits for an operator, below 0.7 it is dropped.
// Compared in thousandths because creative_attributes.confidence is numeric(4, 3).
export const APPLY_MIN_THOUSANDTHS = 900;
export const QUEUE_MIN_THOUSANDTHS = 700;

// A value read from one still thumbnail is stored at this confidence at most, so it is never trusted (below 0.9, the
// threshold of Lift, Attribute performance and the candidate rule) and never outranks a video facts value. The band
// is still decided on the model's own confidence: a thumbnail guess below 0.7 is dropped.
export const THUMBNAIL_MAX_THOUSANDTHS = 500;

export interface ModelAttribute {
  attribute: CreativeAttribute;
  value: string;
  confidence: number;
  evidence: ModelEvidence[];
}

// What the values were read from. With video facts, every value needs at least one evidence item that holds up
// against the rendered facts; with a thumbnail the evidence is a free note and the confidence is capped.
export type BasisRule = { basis: "video_facts"; renderedFacts: string; durationMs: number } | { basis: "thumbnail" };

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

export function formatThousandths(thousandths: number): string {
  return (thousandths / 1000).toFixed(3);
}

// Applies the confidence bands to what the model returned. Anything outside the asked attributes, repeated, outside the
// admin catalog, with an unusable confidence or (video facts) without valid evidence counts as discarded, so a bad
// answer never reaches creative_attributes. A kept thumbnail value is stored capped and counted as queued: it waits
// for a person or for the video facts, never applied on its own.
export function applyConfidencePolicy(
  items: readonly ModelAttribute[],
  wanted: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
  rule: BasisRule,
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
    const evidence =
      rule.basis === "video_facts"
        ? validEvidence(item.evidence, rule.renderedFacts, rule.durationMs)
        : thumbnailEvidence(item.evidence);
    if (band === "discarded" || (rule.basis === "video_facts" && evidence.length === 0)) {
      result.discarded += 1;
      continue;
    }
    const stored = rule.basis === "thumbnail" ? Math.min(thousandths, THUMBNAIL_MAX_THOUSANDTHS) : thousandths;
    result[rule.basis === "thumbnail" ? "queued" : band] += 1;
    result.rows.push({
      attribute: item.attribute,
      value: resolved.value,
      confidence: formatThousandths(stored),
      basis: rule.basis,
      evidence,
    });
  }
  return result;
}
