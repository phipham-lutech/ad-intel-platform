import { z } from "zod";

import { authErrors } from "../iam/auth/auth.errors";

import type { InsightPosition } from "./insights.types";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const MAX_CURSOR_LENGTH = 256;
const CREATED_KEY = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:\d{2})?)$/;

export const insightListSchema = z.object({
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  status: z.enum(["proposed", "confirmed", "retired"]).optional(),
  app_id: z.uuid().optional(),
});

export const insightReviewSchema = z.object({ status: z.enum(["confirmed", "retired"]) });

export const insightIdSchema = z.object({ id: z.uuid() });

export function encodeInsightCursor(position: InsightPosition): string {
  return Buffer.from(JSON.stringify([position.createdKey, position.id]), "utf8").toString("base64url");
}

export function decodeInsightCursor(cursor: string): InsightPosition {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw authErrors.validation("cursor");
  }
  const decoded = z.tuple([z.string().regex(CREATED_KEY), z.uuid()]).safeParse(parsed);
  if (!decoded.success) throw authErrors.validation("cursor");
  const [createdKey, id] = decoded.data;
  const position = { createdKey, id };
  if (encodeInsightCursor(position) !== cursor) throw authErrors.validation("cursor");
  return position;
}
