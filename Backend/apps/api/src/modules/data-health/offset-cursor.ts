import { authErrors } from "../iam/auth/auth.errors";

export interface OffsetPage<T> {
  items: T[];
  next_cursor: string | null;
}

export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64url");
}

// The cursor only carries an offset: these lists are short, and only the latest rows matter to an operator.
export function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const decoded = Number(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!Number.isInteger(decoded) || decoded < 0 || encodeCursor(decoded) !== cursor) {
    throw authErrors.validation("cursor");
  }
  return decoded;
}

// A repository is asked for limit + 1 rows so the extra one says whether another page follows.
export function toPage<T, V>(rows: readonly T[], offset: number, limit: number, view: (row: T) => V): OffsetPage<V> {
  return {
    items: rows.slice(0, limit).map(view),
    next_cursor: rows.length > limit ? encodeCursor(offset + limit) : null,
  };
}
