import type {
  FormulaOs,
  FormulaRecord,
  FormulaRepository,
  FormulaStatus,
  FormulaTransaction,
  FormulaWrite,
} from "./formula.repository";
import type { ThresholdKey, WeightKey } from "./formulas.schemas";
import type { AppScope } from "../iam/rbac/app-scope";
import type { Pool, PoolClient } from "pg";

interface FormulaRow {
  id: string;
  app_id: string | null;
  os: FormulaOs;
  weights: Record<WeightKey, string>;
  thresholds: Partial<Record<ThresholdKey, string>>;
  status: FormulaStatus;
  created_by: string | null;
  activated_at: Date | null;
}

// jsonb_each_text hands every number back as the text it was stored with, so "0.20" stays "0.20" and no weight or
// threshold passes through a float.
const COLUMNS = `id, app_id, os, status, created_by, activated_at,
  (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each_text(weights)) AS weights,
  (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each_text(thresholds)) AS thresholds`;

function toRecord(row: FormulaRow): FormulaRecord {
  return {
    id: row.id,
    appId: row.app_id,
    os: row.os,
    weights: row.weights,
    thresholds: row.thresholds,
    status: row.status,
    createdBy: row.created_by,
    activatedAt: row.activated_at,
  };
}

// The values were validated as plain decimals, so they go into the jsonb as number literals (the column check wants
// numbers) without a float round trip.
function numberObject(values: Readonly<Record<string, string>>): string {
  const entries = Object.entries(values).map(([key, value]) => `${JSON.stringify(key)}:${value}`);
  return `{${entries.join(",")}}`;
}

class PgFormulaTransaction implements FormulaTransaction {
  constructor(private readonly client: PoolClient) {}

  async lockScope(appId: string | null, os: FormulaOs): Promise<void> {
    if (appId === null) {
      await this.client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`formula-default:${os}`]);
      return;
    }
    await this.client.query("SELECT 1 FROM apps WHERE id = $1 FOR UPDATE", [appId]);
  }

  async lockFormula(id: string): Promise<FormulaRecord | null> {
    const result = await this.client.query<FormulaRow>(
      `SELECT ${COLUMNS} FROM formula_versions WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async retireActive(appId: string | null, os: FormulaOs): Promise<void> {
    await this.client.query(
      "UPDATE formula_versions SET status = 'retired' " +
        "WHERE app_id IS NOT DISTINCT FROM $1 AND os = $2 AND status = 'active'",
      [appId, os],
    );
  }

  async activate(id: string): Promise<FormulaRecord> {
    const result = await this.client.query<FormulaRow>(
      `UPDATE formula_versions SET status = 'active', activated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error(`formula version ${id} vanished while it was locked`);
    return toRecord(row);
  }
}

export class PgFormulaRepository implements FormulaRepository {
  constructor(private readonly pool: Pool) {}

  async list(scope: AppScope): Promise<FormulaRecord[]> {
    const filter = scope.toSql("app_id");
    const result = await this.pool.query<FormulaRow>(
      `SELECT ${COLUMNS} FROM formula_versions
       WHERE ${filter.clause}
       ORDER BY (SELECT name FROM apps WHERE apps.id = formula_versions.app_id) NULLS FIRST, os, created_at DESC, id`,
      filter.params,
    );
    return result.rows.map(toRecord);
  }

  async appOs(appId: string): Promise<FormulaOs | null> {
    const result = await this.pool.query<{ os: FormulaOs }>("SELECT os FROM apps WHERE id = $1", [appId]);
    return result.rows[0]?.os ?? null;
  }

  async createDraft(write: FormulaWrite): Promise<FormulaRecord> {
    const result = await this.pool.query<FormulaRow>(
      `INSERT INTO formula_versions (app_id, os, weights, thresholds, status, created_by)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, 'draft', $5) RETURNING ${COLUMNS}`,
      [write.appId, write.os, numberObject(write.weights), numberObject(write.thresholds), write.createdBy],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("formula version insert returned no row");
    return toRecord(row);
  }

  async transaction<T>(work: (tx: FormulaTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(new PgFormulaTransaction(client));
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
