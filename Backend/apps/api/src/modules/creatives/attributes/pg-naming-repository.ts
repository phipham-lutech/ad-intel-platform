import { readStoredSpec } from "./pg-attribute-repository";

import type {
  CatalogRepository,
  CatalogValue,
  NamingConventionRecord,
  NamingRepository,
  NamingStatus,
} from "./attributes.types";
import type { CreativeAttribute, NamingConventionSpec } from "@adintel/shared";
import type { Pool } from "pg";

const COLUMNS = "id::text AS id, ad_account_id::text AS ad_account_id, version, fields, status, created_at";

interface NamingRow {
  id: string;
  ad_account_id: string;
  version: number;
  fields: unknown;
  status: NamingStatus;
  created_at: Date;
}

function toRecord(row: NamingRow): NamingConventionRecord {
  const stored = readStoredSpec(row.fields);
  const spec: NamingConventionSpec = stored.ok ? stored.spec : { separator: "", fields: [] };
  return {
    id: row.id,
    adAccountId: row.ad_account_id,
    version: row.version,
    spec,
    status: row.status,
    createdAt: row.created_at,
  };
}

export class PgNamingRepository implements NamingRepository {
  constructor(private readonly pool: Pool) {}

  async list(adAccountId?: string): Promise<NamingConventionRecord[]> {
    const result = await this.pool.query<NamingRow>(
      `SELECT ${COLUMNS} FROM naming_conventions
       WHERE ($1::uuid IS NULL OR ad_account_id = $1::uuid)
       ORDER BY ad_account_id, version DESC`,
      [adAccountId ?? null],
    );
    return result.rows.map(toRecord);
  }

  async get(id: string): Promise<NamingConventionRecord | null> {
    const result = await this.pool.query<NamingRow>(`SELECT ${COLUMNS} FROM naming_conventions WHERE id = $1::uuid`, [
      id,
    ]);
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  // The account row lock serialises concurrent writers, so two requests cannot both take the same version number.
  async createVersion(
    adAccountId: string,
    spec: NamingConventionSpec,
    userId: string,
  ): Promise<NamingConventionRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const account = await client.query("SELECT id FROM ad_accounts WHERE id = $1::uuid FOR UPDATE", [adAccountId]);
      if (account.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query(
        "UPDATE naming_conventions SET status = 'retired' WHERE ad_account_id = $1::uuid AND status = 'active'",
        [adAccountId],
      );
      const inserted = await client.query<NamingRow>(
        `INSERT INTO naming_conventions (ad_account_id, version, fields, status, created_by)
         SELECT $1::uuid, COALESCE(MAX(version), 0) + 1, $2::jsonb, 'active', $3::uuid
         FROM naming_conventions WHERE ad_account_id = $1::uuid
         RETURNING ${COLUMNS}`,
        [adAccountId, JSON.stringify({ separator: spec.separator, fields: spec.fields }), userId],
      );
      await client.query("COMMIT");
      const row = inserted.rows[0];
      return row === undefined ? null : toRecord(row);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

export class PgCatalogRepository implements CatalogRepository {
  constructor(private readonly pool: Pool) {}

  async listValues(): Promise<CatalogValue[]> {
    const result = await this.pool.query<CatalogValue>(
      "SELECT attribute, value, status FROM creative_attribute_values ORDER BY attribute, value",
    );
    return result.rows;
  }

  async add(attribute: CreativeAttribute, value: string, userId: string): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO creative_attribute_values (attribute, value, created_by) VALUES ($1, $2, $3::uuid)
       ON CONFLICT (attribute, value) DO NOTHING`,
      [attribute, value, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async setStatus(attribute: CreativeAttribute, value: string, status: "active" | "retired"): Promise<boolean> {
    const result = await this.pool.query(
      "UPDATE creative_attribute_values SET status = $3 WHERE attribute = $1 AND value = $2",
      [attribute, value, status],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
