import { zodOutputSchema, type LlmInput, type LlmOutputSchema } from "@adintel/llm-gateway";
import { CREATIVE_ATTRIBUTES, NUMERIC_ATTRIBUTE, type AttributeCatalog, type CreativeAttribute } from "@adintel/shared";
import { z } from "zod";

import type { ModelAttribute } from "./policy";
import type { AiAttributeCandidate, ThumbnailImage } from "./types";

// ai_runs.prompt_version and creative_ai_analyses.prompt_version name the prompt text below; change it with the text.
export const CREATIVE_ATTRIBUTES_PROMPT_VERSION = "attrs-v2";

// Mirrors contracts/schemas/llm-creative-attributes-output.v2.schema.json.
const outputSchema = z.object({
  attributes: z.array(
    z.object({
      attribute: z.enum(CREATIVE_ATTRIBUTES),
      value: z.string(),
      confidence: z.number(),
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

const SYSTEM = [
  "You label mobile app ad creatives (games, apps and short drama films) for a performance marketing team.",
  "You receive one still thumbnail of an ad creative, the creative name, its media kind and a list of attributes.",
  "The creative name is the ad name the team wrote. Read its name tokens as evidence: a ratio such as 9x16 or 16:9",
  "is the aspect ratio, Film means a short drama film, VID means a video, and two-letter codes such as en, es or vi",
  "are the language of the ad.",
  "Answer with JSON only, in the requested schema.",
  "Give every listed attribute exactly one value from its allowed list, the best match even when unsure; never",
  "invent values.",
  "confidence is your calibrated probability from 0 to 1 that the value is correct: high only when the image or the",
  "name shows it, low for a guess.",
  "summary_vi is at most two Vietnamese sentences describing what the creative shows, or null when the image shows",
  "nothing you can describe.",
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

export function buildAttributesInput(
  creative: Pick<AiAttributeCandidate, "wanted" | "displayName" | "mediaKind">,
  catalog: AttributeCatalog,
  image: ThumbnailImage,
): LlmInput {
  const lines = askableAttributes(creative.wanted, catalog).map((attribute) => describeAttribute(attribute, catalog));
  return {
    system: SYSTEM,
    user: [
      `Creative name: ${creative.displayName}`,
      `Media kind: ${creative.mediaKind ?? "unknown"}`,
      "Label these attributes of the creative in the image:",
      ...lines,
    ].join("\n"),
    images: [image],
  };
}
