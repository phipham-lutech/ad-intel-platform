import { resolveAttributeValue } from "@adintel/shared";

import type { AttributeEntry } from "./types";
import type { EnrichmentCreative } from "../pullers/ads-management/client";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

// Measured from the file itself: the aspect ratio of the media and "static" for an image.
export const MEASURED_CONFIDENCE = 1;
// Tokens that Ads Management parsed out of the file name with its own Naming Convention.
export const NAMING_CONFIDENCE = 0.95;

const CONFIDENCE_DIGITS = 3;

function confidenceText(value: number): string {
  return Math.min(1, Math.max(0, value)).toFixed(CONFIDENCE_DIGITS);
}

function catalogValue(
  attribute: CreativeAttribute,
  token: string | null | undefined,
  catalog: AttributeCatalog,
): string | null {
  if (token === null || token === undefined) return null;
  const result = resolveAttributeValue(attribute, token.trim(), catalog);
  return result.ok ? result.value : null;
}

function firstInCatalog(
  attribute: CreativeAttribute,
  tokens: readonly string[],
  catalog: AttributeCatalog,
): string | null {
  for (const token of tokens) {
    const value = catalogValue(attribute, token, catalog);
    if (value !== null) return value;
  }
  return null;
}

// "9:16" is stored as "9x16", the spelling of the aspect_ratio catalog.
function ratioToken(ratio: string | null): string | null {
  return ratio === null ? null : ratio.replace(":", "x");
}

// Maps what Ads Management knows about an asset onto Creative Attributes. A value that is not an active catalog value
// is dropped instead of guessed, so enrichment never adds a value the admin did not approve. Where two fields could
// give the same Attribute the more certain one wins: measured media, then the parsed file name, then the analysis.
export function deriveAttributes(creative: EnrichmentCreative, catalog: AttributeCatalog): AttributeEntry[] {
  const entries = new Map<CreativeAttribute, AttributeEntry>();
  const put = (attribute: CreativeAttribute, value: string | null, confidence: number): void => {
    if (value !== null && !entries.has(attribute)) {
      entries.set(attribute, { attribute, value, confidence: confidenceText(confidence) });
    }
  };
  const analysis = creative.analysis;

  const measured = catalogValue("aspect_ratio", ratioToken(creative.media.aspect_ratio), catalog);
  put("aspect_ratio", measured, MEASURED_CONFIDENCE);
  put(
    "aspect_ratio",
    catalogValue("aspect_ratio", ratioToken(creative.naming.naming_ratio), catalog),
    NAMING_CONFIDENCE,
  );
  if (creative.mime_type.startsWith("image/")) {
    put("format", catalogValue("format", "static", catalog), MEASURED_CONFIDENCE);
  }
  put("concept", catalogValue("concept", creative.naming.concept, catalog), NAMING_CONFIDENCE);
  put("hook_type", catalogValue("hook_type", creative.naming.hook, catalog), NAMING_CONFIDENCE);
  if (analysis !== null) {
    put("hook_type", firstInCatalog("hook_type", analysis.detected_hooks, catalog), analysis.confidence);
    put("opening_visual", firstInCatalog("opening_visual", analysis.visual_style, catalog), analysis.confidence);
  }
  return [...entries.values()];
}
