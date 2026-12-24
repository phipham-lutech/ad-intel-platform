import type { AppRecord, AppRepository, AppWrite, AppWriteResult, Monetization } from "./app.repository";
import type { AdjustTokenSource } from "../../../openapi/contract/catalog.contract";
import type { CohortAge, Os } from "../../../openapi/contract/common.dto";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Pool } from "pg";

const UNIQUE_VIOLATION = "23505";

interface AppRow {
  id: string;
  store_id: string;
  os: Os;
  name: string;
  monetization: Monetization | null;
  cohort_primary_age: CohortAge;
  adjust_app_token: string | null;
  adjust_token_source: AdjustTokenSource | null;
  campaign_count: number;
  ad_accounts: AdAccountJson[];
}

interface AdAccountJson {
  id: string;
  platform: string;
  external_id: string;
  name: string;
  is_tracked: boolean;
  campaign_count: number;
}

// The Campaigns of the App, counted overall and per Ad Account. Both read campaigns by app_id; `a` is the App row.
const COLUMNS = `a.id, a.store_id, a.os, a.name, a.monetization, a.cohort_primary_age, m.adjust_app_token,
  m.source AS adjust_token_source,
  (SELECT count(*)::int FROM campaigns c WHERE c.app_id = a.id) AS campaign_count,
  COALESCE((
    SELECT json_agg(
             json_build_object('id', x.id, 'platform', x.platform_code, 'external_id', x.external_id, 'name', x.name,
                               'is_tracked', x.is_tracked, 'campaign_count', x.campaigns)
             ORDER BY x.campaigns DESC, x.name)
    FROM (
      SELECT aa.id, aa.platform_code, aa.external_id, aa.name, aa.is_tracked, count(*)::int AS campaigns
      FROM campaigns c JOIN ad_accounts aa ON aa.id = c.ad_account_id
      WHERE c.app_id = a.id
      GROUP BY aa.id
    ) x
  ), '[]'::json) AS ad_accounts`;

function toRecord(row: AppRow): AppRecord {
  return {
    id: row.id,
    storeId: row.store_id,
    os: row.os,
    name: row.name,
    monetization: row.monetization,
    cohortPrimaryAge: row.cohort_primary_age,
    adjustAppToken: row.adjust_app_token,
    adjustTokenSource: row.adjust_token_source,
    campaignCount: row.campaign_count,
    adAccounts: row.ad_accounts.map((account) => ({
      id: account.id,
      platform: account.platform,
      externalId: account.external_id,
      name: account.name,
      isTracked: account.is_tracked,
      campaignCount: account.campaign_count,
    })),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === UNIQUE_VIOLATION;
}

export class PgAppRepository implements AppRepository {
  constructor(private readonly pool: Pool) {}

  async list(scope: AppScope, offset: number, limit: number): Promise<AppRecord[]> {
    const filter = scope.toSql("a.id", 3);
    const result = await this.pool.query<AppRow>(
      `SELECT ${COLUMNS}
       FROM apps a LEFT JOIN adjust_app_map m ON m.app_id = a.id
       WHERE ${filter.clause}
       ORDER BY a.name, a.os, a.id
       OFFSET $1 LIMIT $2`,
      [offset, limit, ...filter.params],
    );
    return result.rows.map(toRecord);
  }

  create(write: AppWrite): Promise<AppWriteResult> {
    return this.write(
      `WITH saved AS (
         INSERT INTO apps (store_id, os, name, monetization, cohort_primary_age)
         VALUES ($1, $2, $3, $4, COALESCE($5, 'd7'))
         RETURNING *
       )
       SELECT ${COLUMNS} FROM saved a LEFT JOIN adjust_app_map m ON m.app_id = a.id`,
      [write.storeId, write.os, write.name, write.monetization, write.cohortPrimaryAge ?? null],
    );
  }

  // bundle_id belongs to the App Store number it was looked up for, so another Store ID or OS clears it.
  update(id: string, write: AppWrite): Promise<AppWriteResult> {
    return this.write(
      `WITH saved AS (
         UPDATE apps SET store_id = $2, os = $3, name = $4, monetization = $5,
                cohort_primary_age = COALESCE($6, cohort_primary_age),
                bundle_id = CASE WHEN store_id = $2 AND os = $3 THEN bundle_id END
         WHERE id = $1
         RETURNING *
       )
       SELECT ${COLUMNS} FROM saved a LEFT JOIN adjust_app_map m ON m.app_id = a.id`,
      [id, write.storeId, write.os, write.name, write.monetization, write.cohortPrimaryAge ?? null],
    );
  }

  private async write(sql: string, params: unknown[]): Promise<AppWriteResult> {
    try {
      const result = await this.pool.query<AppRow>(sql, params);
      const row = result.rows[0];
      return row === undefined ? { status: "missing" } : { status: "saved", app: toRecord(row) };
    } catch (error) {
      if (isUniqueViolation(error)) return { status: "duplicate" };
      throw error;
    }
  }
}
