import { z } from "zod";

const MAX_MERGE_SOURCES = 100;
const MAX_SPLIT_MEDIA = 500;

export const mergeSchema = z
  .object({
    target_id: z.uuid(),
    source_ids: z.array(z.uuid()).min(1).max(MAX_MERGE_SOURCES),
  })
  .refine((body) => !body.source_ids.includes(body.target_id), { path: ["source_ids"] })
  .refine((body) => new Set(body.source_ids).size === body.source_ids.length, { path: ["source_ids"] });

export const splitSchema = z.object({
  platform_media_ids: z
    .array(z.uuid())
    .min(1)
    .max(MAX_SPLIT_MEDIA)
    .refine((ids) => new Set(ids).size === ids.length),
});

export const creativeIdSchema = z.uuid();
