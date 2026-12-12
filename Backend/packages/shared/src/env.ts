import type { z } from "zod";

export function loadEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined> = process.env,
): z.output<T> {
  const result = schema.safeParse(source);
  if (result.success) {
    return result.data;
  }
  const lines = result.error.issues.map((issue) => {
    const name = issue.path.map(String).join(".") || "(root)";
    return `${name}: ${issue.message}`;
  });
  throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
}
