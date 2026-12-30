import type {
  AdjustMappingRecord,
  AlertKind,
  AppWithoutTokenRecord,
  CampaignMappingRow,
  MappingRepository,
  MappingSource,
  MappingTransaction,
  SetAdjustTokenResult,
  UnmappedCampaignPage,
} from "./mapping.repository";
import type { AdjustTokenSource } from "../../../openapi/contract/catalog.contract";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Pool, PoolClient } from "pg";

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

interface AdjustRow {
  app_id: string;
  app_name: string;
  os: "android" | "ios";
  adjust_app_token: string | null;
  adjust_token_source: AdjustTokenSource | null;
}

interface UnmappedRow {
  id: string;
  platform_code: string;
  name: string;
  ad_account_name: string;
}

function toMapping(row: AdjustRow): AdjustMappingRecord {
  return {
    appId: row.app_id,
    appName: row.app_name,
    os: row.os,
    adjustAppToken: row.adjust_app_token,
    adjustTokenSource: row.adjust_token_source,
  };
}

function errorCodeOf(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined;
}

class PgMappingTransaction implements MappingTransaction {
  constructor(private readonly client: PoolClient) {}

  async lockCampaign(id: string): Promise<CampaignMappingRow | null> {
    const result = await this.client.query<{ id: string; app_id: string | null; app_mapping_source: MappingSource }>(
      "SELECT id, app_id, app_mapping_source FROM campaigns WHERE id = $1 FOR UPDATE",
      [id],
    );
    const row = result.rows[0];
    return row === undefined ? null : { id: row.id, appId: row.app_id, source: row.app_mapping_source };
  }

  async appExists(id: string): Promise<boolean> {
    const result = await this.client.query("SELECT 1 FROM apps WHERE id = $1", [id]);
    return result.rowCount === 1;
  }

  async setCampaignApp(id: string, appId: string | null, source: MappingSource): Promise<void> {
    await this.client.query("UPDATE campaigns SET app_id = $2, app_mapping_source = $3 WHERE id = $1", [
      id,
      appId,
      source,
    ]);
  }

  async resolveAlerts(campaignId: string, kinds: readonly AlertKind[]): Promise<void> {
    await this.client.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
       WHERE status = 'open' AND kind = ANY($2::text[]) AND ref ->> 'campaign_id' = $1`,
      [campaignId, [...kinds]],
    );
  }

  async openConflictAlert(ref: {
    campaign_id: string;
    manual_app_id: string | null;
    platform_app_id: string;
  }): Promise<void> {
    await this.client.query(
      `INSERT INTO data_health_alerts (kind, ref) VALUES ('app_mapping_conflict', $1::jsonb)
       ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING`,
      [JSON.stringify(ref)],
    );
  }
}

export class PgMappingRepository implements MappingRepository {
  constructor(private readonly pool: Pool) {}

  async listAdjustMappings(scope: AppScope): Promise<AdjustMappingRecord[]> {
    const filter = scope.toSql("a.id");
    const result = await this.pool.query<AdjustRow>(
      `SELECT a.id AS app_id, a.name AS app_name, a.os, m.adjust_app_token, m.source AS adjust_token_source
       FROM apps a LEFT JOIN adjust_app_map m ON m.app_id = a.id
       WHERE ${filter.clause}
       ORDER BY a.name, a.os, a.id`,
      filter.params,
    );
    return result.rows.map(toMapping);
  }

  async setAdjustToken(appId: string, token: string): Promise<SetAdjustTokenResult> {
    try {
      await this.pool.query(
        `INSERT INTO adjust_app_map (app_id, adjust_app_token, source) VALUES ($1, $2, 'manual')
         ON CONFLICT (app_id) DO UPDATE SET adjust_app_token = EXCLUDED.adjust_app_token, source = 'manual'`,
        [appId, token],
      );
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === UNIQUE_VIOLATION) return { status: "token_in_use" };
      if (code === FOREIGN_KEY_VIOLATION) return { status: "app_missing" };
      throw error;
    }
    const result = await this.pool.query<AdjustRow>(
      `SELECT a.id AS app_id, a.name AS app_name, a.os, m.adjust_app_token, m.source AS adjust_token_source
       FROM apps a JOIN adjust_app_map m ON m.app_id = a.id WHERE a.id = $1`,
      [appId],
    );
    const row = result.rows[0];
    return row === undefined ? { status: "app_missing" } : { status: "ok", mapping: toMapping(row) };
  }

  async listAppsWithoutAdjustToken(): Promise<AppWithoutTokenRecord[]> {
    const result = await this.pool.query<{ id: string; name: string; store_id: string; os: "android" | "ios" }>(
      `SELECT a.id, a.name, a.store_id, a.os FROM apps a
       WHERE NOT EXISTS (SELECT 1 FROM adjust_app_map m WHERE m.app_id = a.id)
       ORDER BY a.name, a.os, a.id`,
    );
    return result.rows.map((row) => ({ appId: row.id, name: row.name, storeId: row.store_id, os: row.os }));
  }

  async heldAdjustTokens(): Promise<Set<string>> {
    const result = await this.pool.query<{ adjust_app_token: string }>("SELECT adjust_app_token FROM adjust_app_map");
    return new Set(result.rows.map((row) => row.adjust_app_token));
  }

  async appsOfCampaigns(externalIds: readonly string[]): Promise<Map<string, string>> {
    const result = await this.pool.query<{ external_id: string; app_id: string }>(
      `SELECT external_id, min(app_id::text) AS app_id FROM campaigns
       WHERE external_id = ANY($1::text[]) AND app_id IS NOT NULL
       GROUP BY external_id HAVING count(DISTINCT app_id) = 1`,
      [externalIds],
    );
    return new Map(result.rows.map((row) => [row.external_id, row.app_id]));
  }

  async saveMatchedAdjustTokens(matches: readonly { appId: string; appToken: string }[]): Promise<string[]> {
    const result = await this.pool.query<{ app_id: string }>(
      `INSERT INTO adjust_app_map (app_id, adjust_app_token, source)
       SELECT m.app_id, m.token, 'auto' FROM unnest($1::uuid[], $2::text[]) AS m(app_id, token)
       ON CONFLICT DO NOTHING RETURNING app_id`,
      [matches.map((match) => match.appId), matches.map((match) => match.appToken)],
    );
    return result.rows.map((row) => row.app_id);
  }

  // Starts from the few Campaigns without an App (campaigns_unmapped_idx) and reads only their rollup rows.
  async listUnmappedCampaigns(days: number, offset: number, limit: number): Promise<UnmappedCampaignPage> {
    const ranked = `SELECT c.id, c.platform_code, c.name, c.ad_account_id, s.spend
       FROM campaigns c
       CROSS JOIN LATERAL (
         SELECT sum(d.spend_usd) AS spend FROM agg_campaign_daily d
         WHERE d.campaign_id = c.id AND d.reporting_date > (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - $1::int
       ) s
       WHERE c.app_id IS NULL AND s.spend IS NOT NULL`;
    const [page, total] = await Promise.all([
      this.pool.query<UnmappedRow>(
        `SELECT r.id, r.platform_code, r.name, a.name AS ad_account_name
         FROM (${ranked}) r JOIN ad_accounts a ON a.id = r.ad_account_id
         ORDER BY r.spend DESC, r.name, r.id
         OFFSET $2 LIMIT $3`,
        [days, offset, limit],
      ),
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM (${ranked}) r`, [days]),
    ]);
    return {
      rows: page.rows.map((row) => ({
        id: row.id,
        platform: row.platform_code,
        name: row.name,
        adAccountName: row.ad_account_name,
      })),
      total: total.rows[0]?.total ?? 0,
    };
  }

  async transaction<T>(work: (tx: MappingTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(new PgMappingTransaction(client));
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
