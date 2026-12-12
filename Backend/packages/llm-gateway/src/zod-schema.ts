import { z } from "zod";

import type { LlmOutputSchema } from "./types";

export function zodOutputSchema<T>(name: string, schema: z.ZodType<T>): LlmOutputSchema<T> {
  return {
    name,
    jsonSchema: z.toJSONSchema(schema, { target: "draft-2020-12" }),
    parse: (value) => schema.parse(value),
  };
}
