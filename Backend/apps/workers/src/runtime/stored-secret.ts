import { z } from "zod";

export const tiktokSecretSchema = z.object({
  app_id: z.string().min(1),
  app_secret: z.string().min(1),
  access_token: z.string().min(1),
});

// The message never carries the decrypted text or a zod issue, which may echo a value.
export function openSecret<T>(schema: z.ZodType<T>, plain: string): T {
  let value: unknown;
  try {
    value = JSON.parse(plain);
  } catch {
    value = null;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("the stored secret lacks a field the check needs");
  return parsed.data;
}
