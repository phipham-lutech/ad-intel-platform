import { zodOutputSchema, type LlmInput, type LlmOutputSchema } from "@adintel/llm-gateway";
import { CREATIVE_ATTRIBUTES, NUMERIC_ATTRIBUTE, type AttributeCatalog, type CreativeAttribute } from "@adintel/shared";
import { z } from "zod";

import type { ModelAttribute } from "./policy";
import type { ThumbnailImage } from "./types";

const outputSchema = z.object({
  attributes: z.array(
    z.object({
      attribute: z.enum(CREATIVE_ATTRIBUTES),
      value: z.string(),
      confidence: z.number(),
    }),
  ),
});

export const ATTRIBUTES_OUTPUT_SCHEMA: LlmOutputSchema<{ attributes: ModelAttribute[] }> = zodOutputSchema(
  "creative_attributes",
  outputSchema,
);

const SYSTEM = [
  "You label mobile app ad creatives for a performance marketing team.",
  "You receive one still thumbnail of an ad creative and a list of attributes to label.",
  "Answer with JSON only, in the requested schema.",
  "For each attribute pick exactly one value from its allowed list; never invent values.",
  "confidence is your calibrated probability from 0 to 1 that the value is correct.",
  "Leave an attribute out when the still image cannot show it. A guess must carry a low confidence.",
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
  wanted: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
  image: ThumbnailImage,
): LlmInput {
  const lines = askableAttributes(wanted, catalog).map((attribute) => describeAttribute(attribute, catalog));
  return {
    system: SYSTEM,
    user: ["Label these attributes of the creative in the image:", ...lines].join("\n"),
    images: [image],
  };
}
