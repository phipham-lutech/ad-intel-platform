import { zodOutputSchema, type LlmInput, type LlmOutputSchema } from "@adintel/llm-gateway";
import { CREATIVE_ATTRIBUTES, NUMERIC_ATTRIBUTE, type AttributeCatalog, type CreativeAttribute } from "@adintel/shared";
import { z } from "zod";

import type { ModelAttribute } from "./policy";
import type { AiAttributeCandidate, EnrichmentContext, PromptVersions, ThumbnailImage } from "./types";

// creative_ai_analyses.prompt_version names the prompt text below; change it with the text. Video facts and thumbnail
// prompts have their own versions, so a Creative analyzed from its thumbnail is analyzed again once facts are ready.
export const VIDEO_FACTS_PROMPT_VERSION = "attrs-v3";
export const THUMBNAIL_PROMPT_VERSION = "attrs-v3-thumbnail";
export const PROMPT_VERSIONS: PromptVersions = {
  videoFacts: VIDEO_FACTS_PROMPT_VERSION,
  thumbnail: THUMBNAIL_PROMPT_VERSION,
};

// The version the gateway records in ai_runs.prompt_version: the attrs-v3 family, whichever basis the call used.
export const CREATIVE_ATTRIBUTES_PROMPT_VERSION = VIDEO_FACTS_PROMPT_VERSION;

// Mirrors contracts/schemas/llm-creative-attributes-output.v3.schema.json.
const outputSchema = z.object({
  attributes: z.array(
    z.object({
      attribute: z.enum(CREATIVE_ATTRIBUTES),
      value: z.string(),
      confidence: z.number(),
      evidence: z.array(z.object({ at_ms: z.number().nullable(), quote: z.string() })),
    }),
  ),
  summary_vi: z.string().nullable(),
});

export interface AttributesAnswer {
  attributes: ModelAttribute[];
  summary_vi: string | null;
}

export const ATTRIBUTES_OUTPUT_SCHEMA: LlmOutputSchema<AttributesAnswer> = zodOutputSchema(
  "creative_attributes",
  outputSchema,
);

const ROLE = "You label mobile app ad creatives (games, apps and short drama films) for a performance marketing team.";

const NAME_TOKENS = [
  "The creative name is the ad name the team wrote. Read its name tokens as evidence: a ratio such as 9x16 or 16:9",
  "is the aspect ratio, Film means a short drama film, VID means a video, and two-letter codes such as en, es or vi",
  "are the language of the ad.",
].join(" ");

const ANSWER_RULES = [
  "Answer with JSON only, in the requested schema.",
  "Give every listed attribute exactly one value from its allowed list, the best match even when unsure; never",
  "invent values.",
  "summary_vi is at most two Vietnamese sentences describing what the creative shows, or null when you cannot tell.",
  "The Ads Management analysis, when given, was written by another model about the same asset and may be wrong: use",
  "it only as context, never copy its words as a value and never quote it as evidence.",
].join(" ");

const VIDEO_SYSTEM = [
  ROLE,
  "You receive the video facts of an ad video: neutral, timestamped observations of what is seen and heard, one per",
  "line, each line stamped with its moment in milliseconds from the start of the video. You also receive the",
  "creative name, its media kind and a list of attributes.",
  NAME_TOKENS,
  ANSWER_RULES,
  "confidence is your calibrated probability from 0 to 1 that the value is correct: high only when the facts show",
  "it, low for a guess.",
  "evidence lists one to three facts that show the value: at_ms is the moment in milliseconds of that fact (the",
  "start of its line), and quote is a short part of that line copied word for word from the video facts. A value",
  "without a quote copied from the facts is discarded.",
].join(" ");

const THUMBNAIL_SYSTEM = [
  ROLE,
  "You receive one still thumbnail of an ad creative, the creative name, its media kind and a list of attributes.",
  NAME_TOKENS,
  ANSWER_RULES,
  "confidence is your calibrated probability from 0 to 1 that the value is correct: high only when the image or the",
  "name shows it, low for a guess.",
  "evidence lists one or two short notes on what in the image or the name shows the value; at_ms is always null.",
].join(" ");

function describeAttribute(attribute: CreativeAttribute, catalog: AttributeCatalog): string {
  if (attribute === NUMERIC_ATTRIBUTE) {
    return `- ${attribute}: seconds before the main hook appears, as a plain decimal string such as "2" or "1.5"`;
  }
  const values = catalog[attribute] ?? [];
  return `- ${attribute}: one of ${values.join(", ")}`;
}

// An enum Attribute with no active catalog value cannot be answered (policy drops anything outside the catalog), so
// it is never put in front of the model.
export function askableAttributes(
  wanted: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
): CreativeAttribute[] {
  return wanted.filter((attribute) => attribute === NUMERIC_ATTRIBUTE || (catalog[attribute]?.length ?? 0) > 0);
}

const MAX_CONTEXT_LENGTH = 1200;

function enrichmentLines(context: EnrichmentContext | null): string[] {
  if (context === null) return [];
  const parts = [
    context.summary === null ? null : `summary: ${context.summary.slice(0, MAX_CONTEXT_LENGTH)}`,
    context.detectedHooks.length === 0 ? null : `detected hooks: ${context.detectedHooks.join("; ")}`,
    context.visualStyle.length === 0 ? null : `visual style: ${context.visualStyle.join("; ")}`,
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return [];
  return ["Ads Management analysis (context only, may be wrong):", ...parts.map((part) => `  ${part}`)];
}

type PromptCreative = Pick<AiAttributeCandidate, "wanted" | "displayName" | "mediaKind" | "enrichment">;

function header(creative: PromptCreative): string[] {
  return [`Creative name: ${creative.displayName}`, `Media kind: ${creative.mediaKind ?? "unknown"}`];
}

export function buildAttributesInput(
  creative: PromptCreative,
  catalog: AttributeCatalog,
  image: ThumbnailImage,
): LlmInput {
  const lines = askableAttributes(creative.wanted, catalog).map((attribute) => describeAttribute(attribute, catalog));
  return {
    system: THUMBNAIL_SYSTEM,
    user: [
      ...header(creative),
      ...enrichmentLines(creative.enrichment),
      "Label these attributes of the creative in the image:",
      ...lines,
    ].join("\n"),
    images: [image],
  };
}

// `asked` is already narrowed to what the model must answer: measured Attributes are left out by the caller.
export function buildVideoFactsInput(
  creative: PromptCreative,
  asked: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
  renderedFacts: string,
): LlmInput {
  return {
    system: VIDEO_SYSTEM,
    user: [
      ...header(creative),
      ...enrichmentLines(creative.enrichment),
      "Video facts:",
      renderedFacts,
      "Label these attributes of the video from its facts:",
      ...asked.map((attribute) => describeAttribute(attribute, catalog)),
    ].join("\n"),
  };
}
