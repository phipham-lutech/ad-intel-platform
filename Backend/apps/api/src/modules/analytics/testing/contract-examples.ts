import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { z } from "zod";

const EXAMPLES = resolve(__dirname, "../../../../../../contracts/schemas/examples");

// A valid document from Backend/contracts/schemas/examples, parsed by the generated Zod schema so a stale example
// fails the test instead of feeding it a shape the contract no longer allows.
export function contractExample<T extends z.ZodType>(
  module: string,
  schema: T,
  typeName: string,
  name: string,
): z.output<T> {
  const file = JSON.parse(readFileSync(resolve(EXAMPLES, module, `${typeName}.examples.json`), "utf8")) as {
    valid: Record<string, unknown>;
  };
  const example = file.valid[name];
  if (example === undefined) throw new Error(`no example ${name} in ${module}/${typeName}`);
  return schema.parse(example);
}

export function firstOf<T>(items: readonly T[]): T {
  const first = items[0];
  if (first === undefined) throw new Error("the example has no item");
  return first;
}
