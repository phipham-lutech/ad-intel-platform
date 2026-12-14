import { z } from "zod";

export const uuidSchema = z.uuid();

export const manualAttributesSchema = z.object({
  attributes: z
    .array(z.object({ attribute: z.string().min(1).max(64), value: z.string().max(256) }))
    .min(1)
    .max(10),
});

export const namingInputSchema = z.object({
  ad_account_id: z.uuid(),
  separator: z.string().min(1).max(16),
  fields: z
    .array(z.object({ attribute: z.string().min(1).max(64), position: z.number().int().min(0).max(1000) }))
    .min(1)
    .max(10),
});

export const namingPreviewSchema = z.object({ name: z.string().min(1).max(512) });

export const namingQuerySchema = z.object({ ad_account_id: z.uuid().optional() });
