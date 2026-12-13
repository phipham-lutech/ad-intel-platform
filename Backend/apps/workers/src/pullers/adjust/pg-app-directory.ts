import type { AdjustOs, AdjustTrackedApp } from "./plan";
import type { AdjustAppDirectory } from "./ports";
import type { Pool } from "pg";

interface AppRow {
  app_id: string;
  app_token: string;
  os: AdjustOs;
}

// The apps an admin mapped to an Adjust app token (FR-CON-02). The Adjust app token is the account of a pull.
export class PgAdjustAppDirectory implements AdjustAppDirectory {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async trackedApps(): Promise<AdjustTrackedApp[]> {
    const result = await this.pool.query<AppRow>(
      `SELECT a.id AS app_id, m.adjust_app_token AS app_token, a.os AS os
         FROM adjust_app_map m
         JOIN apps a ON a.id = m.app_id
        ORDER BY a.bundle_id, a.os`,
    );
    return result.rows.map((row) => ({ appId: row.app_id, appToken: row.app_token, os: row.os }));
  }
}
