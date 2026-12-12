import { createHash, randomBytes } from "node:crypto";

export const SESSION_STORE = Symbol("SESSION_STORE");

export const SESSION_IDLE_TTL_SECONDS = 12 * 60 * 60;

export interface SessionRecord {
  userId: string;
  csrfToken: string;
  createdAt: string;
}

export interface SessionStore {
  create(record: SessionRecord): Promise<string>;
  get(sessionId: string): Promise<SessionRecord | null>;
  destroy(sessionId: string): Promise<void>;
  destroyAllForUser(userId: string, exceptSessionId?: string): Promise<void>;
}

export function newSessionId(): string {
  return randomBytes(32).toString("base64url");
}

export function newCsrfToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashSessionId(sessionId: string): string {
  return createHash("sha256").update(sessionId).digest("hex");
}
