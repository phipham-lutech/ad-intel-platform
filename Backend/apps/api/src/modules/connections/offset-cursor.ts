import { authErrors } from "../iam/auth/auth.errors";

export function encodeOffset(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64url");
}

// The cursor only carries an offset: these lists hold at most a few thousand rows and have no single unique sort key.
export function decodeOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const decoded = Number(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!Number.isInteger(decoded) || decoded < 0 || encodeOffset(decoded) !== cursor) {
    throw authErrors.validation("cursor");
  }
  return decoded;
}
