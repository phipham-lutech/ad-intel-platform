import type { FxRateKey, FxRateStore, FxRateWrite, FxSaveHook, FxSaveOutcome } from "./types";
import type { Pool, PoolClient } from "pg";

const PROVISIONAL_KIND = "fx_provisional";

function alertRef(key: FxRateKey): string {
  return JSON.stringify({ rate_date: key.rateDate, currency: key.currency });
}

// fx_daily_rates keeps USD as source_currency and the Original Currency as target_currency, with rate = units of the
// Original Currency per 1 USD (migration 20261213000230). The job only ever writes is_override = false, so the primary
// key lets an admin override of the same day live beside the provider row and win in fx_effective_rates.
export class PgFxRateStore implements FxRateStore {
  constructor(private readonly pool: Pool) {}

  async trackedCurrencies(): Promise<string[]> {
    const result = await this.pool.query<{ currency: string }>(
      "SELECT DISTINCT currency FROM ad_accounts WHERE is_tracked ORDER BY currency",
    );
    return result.rows.map((row) => row.currency);
  }

  async openProvisional(sinceDate: string, beforeDate: string): Promise<FxRateKey[]> {
    const result = await this.pool.query<{ rate_date: string; currency: string }>(
      `SELECT ref->>'rate_date' AS rate_date, ref->>'currency' AS currency
         FROM data_health_alerts
        WHERE kind = $1 AND status = 'open'
          AND ref->>'rate_date' >= $2 AND ref->>'rate_date' < $3 AND ref ? 'currency'
        ORDER BY 1, 2`,
      [PROVISIONAL_KIND, sinceDate, beforeDate],
    );
    return result.rows.map((row) => ({ rateDate: row.rate_date, currency: row.currency }));
  }

  async saveProviderRate(write: FxRateWrite, beforeCommit?: FxSaveHook): Promise<FxSaveOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const outcome = await this.save(client, write);
      if (outcome.inserted && beforeCommit) await beforeCommit(outcome);
      await client.query("COMMIT");
      return outcome;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async raiseProvisional(key: FxRateKey): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO data_health_alerts (kind, ref)
       SELECT $1, $2::jsonb
        WHERE NOT EXISTS (
          SELECT 1 FROM fx_daily_rates
           WHERE rate_date = $3 AND source_currency = 'USD' AND target_currency = $4
        )
       ON CONFLICT DO NOTHING`,
      [PROVISIONAL_KIND, alertRef(key), key.rateDate, key.currency],
    );
    return (result.rowCount ?? 0) > 0;
  }

  private async save(client: PoolClient, write: FxRateWrite): Promise<FxSaveOutcome> {
    const inserted = await client.query<{ rate: string }>(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override)
       VALUES ($1, 'USD', $2, $3, $4, false)
       ON CONFLICT (rate_date, source_currency, target_currency, is_override) DO NOTHING
       RETURNING rate::text AS rate`,
      [write.rateDate, write.currency, write.rate, write.provider],
    );
    const row = inserted.rows[0];
    if (row === undefined) {
      const existing = await client.query<{ rate: string }>(
        `SELECT rate::text AS rate FROM fx_daily_rates
          WHERE rate_date = $1 AND source_currency = 'USD' AND target_currency = $2 AND NOT is_override`,
        [write.rateDate, write.currency],
      );
      return {
        inserted: false,
        overridden: false,
        replacedProvisional: false,
        storedRate: existing.rows[0]?.rate ?? write.rate,
      };
    }
    const override = await client.query(
      `SELECT 1 FROM fx_daily_rates
        WHERE rate_date = $1 AND source_currency = 'USD' AND target_currency = $2 AND is_override`,
      [write.rateDate, write.currency],
    );
    const resolved = await client.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
        WHERE kind = $1 AND status = 'open' AND ref = $2::jsonb`,
      [PROVISIONAL_KIND, alertRef(write)],
    );
    return {
      inserted: true,
      overridden: (override.rowCount ?? 0) > 0,
      replacedProvisional: (resolved.rowCount ?? 0) > 0,
      storedRate: row.rate,
    };
  }
}
