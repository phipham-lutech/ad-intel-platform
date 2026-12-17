export const CREATIVE_ATTRIBUTES = [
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

export type CreativeAttribute = (typeof CREATIVE_ATTRIBUTES)[number];

export const ATTRIBUTE_SOURCES = ["manual", "enrichment", "naming", "ai"] as const;

export type AttributeSource = (typeof ATTRIBUTE_SOURCES)[number];

export const NUMERIC_ATTRIBUTE: CreativeAttribute = "hook_seconds";

export const MAX_ATTRIBUTE_VALUE_LENGTH = 64;

const ATTRIBUTE_SET: ReadonlySet<string> = new Set<string>(CREATIVE_ATTRIBUTES);

export function isCreativeAttribute(value: unknown): value is CreativeAttribute {
  return typeof value === "string" && ATTRIBUTE_SET.has(value);
}

// Lower number wins: manual > enrichment > naming > ai (FR-CRE-02). Mirrors creative_attributes_effective.
export function sourcePriority(source: AttributeSource): number {
  return ATTRIBUTE_SOURCES.indexOf(source);
}

export type AttributeCatalog = Partial<Record<CreativeAttribute, readonly string[]>>;
