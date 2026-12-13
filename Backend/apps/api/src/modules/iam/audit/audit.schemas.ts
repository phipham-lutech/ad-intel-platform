import { z } from "zod";

import { normalizeFeatureQuery } from "./audit.features";
import { authErrors } from "../auth/auth.errors";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const DIGITS = /^\d{1,18}$/;

export const auditQuerySchema = z
  .object({
    actor_id: z.uuid().optional(),
    feature: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
      .transform(normalizeFeatureQuery)
      .optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    cursor: z.string().min(1).max(64).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  })
  .refine(
    (query) => query.from === undefined || query.to === undefined || Date.parse(query.from) <= Date.parse(query.to),
    {
      path: ["to"],
    },
  );

export type AuditQueryInput = z.output<typeof auditQuerySchema>;

export function encodeCursor(pagingKey: string): string {
  return Buffer.from(pagingKey, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): string {
  const key = Buffer.from(cursor, "base64url").toString("utf8");
  if (!DIGITS.test(key)) throw authErrors.validation("cursor");
  return key;
}
