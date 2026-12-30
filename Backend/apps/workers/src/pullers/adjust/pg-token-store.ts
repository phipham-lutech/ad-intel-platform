import type { AdjustOs } from "./plan";
import type { AdjustTokenStore } from "./ports";
import type { AdjustTokenMatch, UnmappedApp } from "@adintel/platform-clients";
import type { Pool } from "pg";

interface UnmappedRow {
  id: string;
  store_id: string;
  os: AdjustOs;
}

const UNMAPPED_SQL = `
SELECT a.id, a.store_id, a.os
  FROM apps a
 WHERE NOT EXISTS (SELECT 1 FROM adjust_app_map m WHERE m.app_id = a.id)
 ORDER BY a.store_id, a.os`;

// DO NOTHING on either key: an admin who set a token in the meantime keeps it, and a token taken meanwhile stays put.
const SAVE_SQL = `
INSERT INTO adjust_app_map (app_id, adjust_app_token, source)
SELECT m.app_id, m.token, 'auto' FROM unnest($1::uuid[], $2::text[]) AS m(app_id, token)
ON CONFLICT DO NOTHING`;

export class PgAdjustTokenStore implements AdjustTokenStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async unmappedApps(): Promise<UnmappedApp[]> {
    const result = await this.pool.query<UnmappedRow>(UNMAPPED_SQL);
    return result.rows.map((row) => ({ appId: row.id, storeId: row.store_id, os: row.os }));
  }

  async heldTokens(): Promise<Set<string>> {
    const result = await this.pool.query<{ adjust_app_token: string }>("SELECT adjust_app_token FROM adjust_app_map");
    return new Set(result.rows.map((row) => row.adjust_app_token));
  }

  async saveMatches(matches: readonly AdjustTokenMatch[]): Promise<number> {
    const result = await this.pool.query(SAVE_SQL, [matches.map((m) => m.appId), matches.map((m) => m.appToken)]);
    return result.rowCount ?? 0;
  }
}
