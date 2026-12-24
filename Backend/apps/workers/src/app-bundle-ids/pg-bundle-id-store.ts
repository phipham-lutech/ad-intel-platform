import type { AppWithoutBundleId, BundleIdMatch, BundleIdStore } from "./app-bundle-ids-job";
import type { Pool } from "pg";

const MISSING_SQL = `
SELECT id, store_id
  FROM apps
 WHERE os = 'ios' AND bundle_id IS NULL
 ORDER BY store_id`;

// A bundle ID someone entered meanwhile stays, an App whose Store ID was edited meanwhile gets nothing, and one
// another App already holds is not taken.
const SAVE_SQL = `
UPDATE apps a
   SET bundle_id = m.bundle_id
  FROM (SELECT DISTINCT ON (bundle_id) app_id, store_id, bundle_id
          FROM unnest($1::uuid[], $2::text[], $3::text[]) AS t(app_id, store_id, bundle_id)
         ORDER BY bundle_id, store_id) m
 WHERE a.id = m.app_id AND a.os = 'ios' AND a.store_id = m.store_id AND a.bundle_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM apps held WHERE held.bundle_id = m.bundle_id)`;

export class PgBundleIdStore implements BundleIdStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async iosAppsWithoutBundleId(): Promise<AppWithoutBundleId[]> {
    const result = await this.pool.query<{ id: string; store_id: string }>(MISSING_SQL);
    return result.rows.map((row) => ({ appId: row.id, storeId: row.store_id }));
  }

  async save(matches: readonly BundleIdMatch[]): Promise<number> {
    const result = await this.pool.query(SAVE_SQL, [
      matches.map((match) => match.appId),
      matches.map((match) => match.storeId),
      matches.map((match) => match.bundleId),
    ]);
    return result.rowCount ?? 0;
  }
}
