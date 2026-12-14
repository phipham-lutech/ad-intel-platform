import { commonV1 } from "@adintel/contracts";
import { z } from "zod";

import { coverageKey, liftKeyText } from "./lift-math";

import type { ActiveInsight, InsightStore, LiftBasis, LiftDirection, LiftKey, LiftRow, NewInsight } from "./types";
import type { Pool, PoolClient } from "pg";

// Held while an Insight is checked against the existing ones and inserted, so two runs cannot both propose one.
export const INSIGHT_WRITE_LOCK_KEY = 7_210_004;

export const AUTO_RETIRE_ACTOR = "system:ai-insights";

const DIRECTION_OF_CODE: Readonly<Record<string, LiftDirection>> = {
  ATTRIBUTE_VALUE_OUTPERFORMS: "outperforms",
  ATTRIBUTE_VALUE_UNDERPERFORMS: "underperforms",
};

const liftRowSchema = z.object({
  computed_on: z.string(),
  basis: z.enum(["mmp", "platform_only"]),
  app_id: z.string(),
  os: commonV1.Os,
  platform_code: z.string(),
  cohort_age: z.string(),
  attribute: z.string(),
  value: z.string(),
  with_n: z.number().int(),
  without_n: z.number().int(),
  win_rate_with: z.string(),
  win_rate_without: z.string(),
  lift: z.string().nullable(),
  ci_low: z.string().nullable(),
  ci_high: z.string().nullable(),
});

const evidenceSchema = z.object({
  lift: z.array(
    z.object({
      basis: z.enum(["mmp", "platform_only"]),
      app_id: z.string(),
      os: commonV1.Os,
      platform_code: z.string(),
      cohort_age: z.string(),
      attribute: z.string(),
      value: z.string(),
    }),
  ),
});

const SELECT_LIFT = `
  SELECT computed_on::text AS computed_on, basis, app_id::text AS app_id, os, platform_code, cohort_age, attribute,
         value, with_n, without_n, win_rate_with::text AS win_rate_with, win_rate_without::text AS win_rate_without,
         lift::text AS lift, ci_low::text AS ci_low, ci_high::text AS ci_high
  FROM lift_results`;

function toLiftRow(raw: unknown): LiftRow {
  const row = liftRowSchema.parse(raw);
  return {
    computedOn: row.computed_on,
    basis: row.basis,
    appId: row.app_id,
    os: row.os,
    platformCode: row.platform_code,
    cohortAge: row.cohort_age,
    attribute: row.attribute,
    value: row.value,
    withN: row.with_n,
    withoutN: row.without_n,
    winRateWith: row.win_rate_with,
    winRateWithout: row.win_rate_without,
    lift: row.lift,
    ciLow: row.ci_low,
    ciHigh: row.ci_high,
  };
}

interface InsightCoverageRow {
  statement_code: string;
  app_id: string | null;
  os: string | null;
  platform: string | null;
  basis: LiftBasis | null;
  attribute: string | null;
  value: string | null;
}

// An Insight is covered, and its statement is not proposed again, while it is proposed or confirmed, and after an
// operator retired it (their decision stands). One the system retired because the Lift weakened may come back.
const COVERING_INSIGHTS = `
  SELECT statement_code, scope->>'app_id' AS app_id, scope->>'os' AS os, scope->>'platform' AS platform,
         params->>'basis' AS basis, params->>'attribute' AS attribute, params->>'value' AS value
  FROM insights
  WHERE status IN ('proposed', 'confirmed')
     OR (status = 'retired' AND reviewed_by IS NOT NULL AND NOT (evidence ? 'auto_retired_at'))`;

function coverageOf(row: InsightCoverageRow): string | null {
  const direction = DIRECTION_OF_CODE[row.statement_code];
  const { app_id: appId, os, platform, basis, attribute, value } = row;
  if (
    direction === undefined ||
    appId === null ||
    os === null ||
    platform === null ||
    basis === null ||
    attribute === null ||
    value === null
  ) {
    return null;
  }
  return coverageKey({ appId, os, platform, basis, attribute, value, direction });
}

export class PgInsightStore implements InsightStore {
  constructor(private readonly pool: Pool) {}

  async latestComputedOn(): Promise<string | null> {
    const result = await this.pool.query<{ computed_on: string | null }>(
      "SELECT max(computed_on)::text AS computed_on FROM lift_results",
    );
    return result.rows[0]?.computed_on ?? null;
  }

  async notableLift(computedOn: string): Promise<LiftRow[]> {
    const result = await this.pool.query(
      `${SELECT_LIFT}
       WHERE computed_on = $1 AND lift IS NOT NULL AND (ci_low > 1 OR ci_high < 1)
       ORDER BY app_id, os, platform_code, basis, cohort_age, attribute, value`,
      [computedOn],
    );
    return result.rows.map(toLiftRow);
  }

  async liftRows(computedOn: string, keys: readonly LiftKey[]): Promise<LiftRow[]> {
    const appIds = [...new Set(keys.map((key) => key.appId))];
    if (appIds.length === 0) return [];
    const result = await this.pool.query(`${SELECT_LIFT} WHERE computed_on = $1 AND app_id = ANY($2::uuid[])`, [
      computedOn,
      appIds,
    ]);
    const wanted = new Set(keys.map(liftKeyText));
    return result.rows.map(toLiftRow).filter((row) => wanted.has(liftKeyText(row)));
  }

  async activeInsights(): Promise<ActiveInsight[]> {
    const result = await this.pool.query<{
      id: string;
      status: "proposed" | "confirmed";
      statement_code: string;
      evidence: unknown;
    }>(
      "SELECT id::text AS id, status, statement_code, evidence FROM insights WHERE status IN ('proposed', 'confirmed')",
    );
    return result.rows.flatMap((row) => {
      const direction = DIRECTION_OF_CODE[row.statement_code];
      const evidence = evidenceSchema.safeParse(row.evidence);
      if (direction === undefined || !evidence.success) return [];
      return [
        {
          id: row.id,
          status: row.status,
          direction,
          evidenceKeys: evidence.data.lift.map((item): LiftKey => ({
            basis: item.basis,
            appId: item.app_id,
            os: item.os,
            platformCode: item.platform_code,
            cohortAge: item.cohort_age,
            attribute: item.attribute,
            value: item.value,
          })),
        },
      ];
    });
  }

  async coveredKeys(): Promise<ReadonlySet<string>> {
    const result = await this.pool.query<InsightCoverageRow>(COVERING_INSIGHTS);
    return new Set(result.rows.flatMap((row) => coverageOf(row) ?? []));
  }

  async autoRetire(id: string, reason: string): Promise<boolean> {
    return this.inTransaction(async (client) => {
      const updated = await client.query<{ before_status: string }>(
        `UPDATE insights AS i
            SET status = 'retired',
                evidence = i.evidence || jsonb_build_object('auto_retired_at', now(), 'auto_retired_reason', $2::text)
           FROM (SELECT id, status FROM insights WHERE id = $1 FOR UPDATE) AS prior
          WHERE i.id = prior.id AND i.status IN ('proposed', 'confirmed')
          RETURNING prior.status AS before_status`,
        [id, reason],
      );
      const before = updated.rows[0]?.before_status;
      if (before === undefined) return false;
      await client.query(
        `INSERT INTO audit_log (actor_label, action, entity_type, entity_id, permission, before, after)
         VALUES ($1, 'SYSTEM retire insight', 'insights', $2, NULL, $3::jsonb, $4::jsonb)`,
        [AUTO_RETIRE_ACTOR, id, JSON.stringify({ status: before }), JSON.stringify({ status: "retired", reason })],
      );
      return true;
    });
  }

  async insertProposed(insight: NewInsight): Promise<boolean> {
    return this.inTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock($1)", [INSIGHT_WRITE_LOCK_KEY]);
      const direction = DIRECTION_OF_CODE[insight.statementCode];
      const basis = insight.params.basis;
      const attribute = insight.params.attribute;
      const value = insight.params.value;
      if (
        direction === undefined ||
        typeof basis !== "string" ||
        typeof attribute !== "string" ||
        typeof value !== "string"
      ) {
        throw new TypeError(`insight ${insight.statementCode} lacks the fields its coverage key needs`);
      }
      const key = coverageKey({
        appId: insight.scope.app_id,
        os: insight.scope.os,
        platform: insight.scope.platform,
        basis,
        attribute,
        value,
        direction,
      });
      const existing = await client.query<InsightCoverageRow>(COVERING_INSIGHTS);
      if (existing.rows.some((row) => coverageOf(row) === key)) return false;
      await client.query(
        `INSERT INTO insights (status, scope, statement_code, params, evidence, ai_text_vi, created_by_run)
         VALUES ('proposed', $1::jsonb, $2, $3::jsonb, $4::jsonb, $5, $6)`,
        [
          JSON.stringify(insight.scope),
          insight.statementCode,
          JSON.stringify(insight.params),
          JSON.stringify(insight.evidence),
          insight.aiTextVi,
          insight.createdByRun,
        ],
      );
      return true;
    });
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
