import type { FxListFilter, FxRateRecord, FxRepository, FxTransaction } from "./fx.repository";
import type { Pool, PoolClient } from "pg";

interface FxRow {
  rate_date: string;
  source_currency: string;
  target_currency: string;
  rate: string;
  provider: string;
  is_override: boolean;
  provisional: boolean;
  fetched_at: Date;
}

const ROW_COLUMNS = `to_char(rate_date, 'YYYY-MM-DD') AS rate_date, source_currency, target_currency,
  rate::text AS rate, provider, is_override, false AS provisional, fetched_at`;

function toRecord(row: FxRow): FxRateRecord {
  return {
    rateDate: row.rate_date,
    sourceCurrency: row.source_currency,
    targetCurrency: row.target_currency,
    rate: row.rate,
    provider: row.provider,
    isOverride: row.is_override,
    provisional: row.provisional,
    fetchedAt: row.fetched_at,
  };
}

function alertRef(rateDate: string, currency: string): string {
  return JSON.stringify({ rate_date: rateDate, currency });
}

class PgFxTransaction implements FxTransaction {
  constructor(private readonly client: PoolClient) {}

  async effectiveRate(rateDate: string, targetCurrency: string): Promise<FxRateRecord | null> {
    const result = await this.client.query<FxRow>(
      `SELECT ${ROW_COLUMNS} FROM fx_effective_rates
       WHERE rate_date = $1 AND source_currency = 'USD' AND target_currency = $2`,
      [rateDate, targetCurrency],
    );
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async saveOverride(rateDate: string, targetCurrency: string, rate: string): Promise<FxRateRecord> {
    const result = await this.client.query<FxRow>(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override)
       VALUES ($1, 'USD', $2, $3, 'override', true)
       ON CONFLICT (rate_date, source_currency, target_currency, is_override)
         DO UPDATE SET rate = EXCLUDED.rate, provider = EXCLUDED.provider, fetched_at = now()
       RETURNING ${ROW_COLUMNS}`,
      [rateDate, targetCurrency, rate],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("fx override upsert returned no row");
    return toRecord(row);
  }

  // The daily job raises this alert with the same ref shape (rate_date, currency) when a day has no rate.
  async resolveProvisionalAlert(rateDate: string, targetCurrency: string): Promise<boolean> {
    const result = await this.client.query(
      `UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
       WHERE kind = 'fx_provisional' AND status = 'open' AND ref = $1::jsonb`,
      [alertRef(rateDate, targetCurrency)],
    );
    return (result.rowCount ?? 0) > 0;
  }
}

export class PgFxRepository implements FxRepository {
  constructor(private readonly pool: Pool) {}

  // Stored days plus the days still on Provisional FX: an open fx_provisional alert in the range shows the rate that
  // stands in for it (the latest earlier day), flagged provisional, so the screen can tell it from an official rate.
  async list(filter: FxListFilter): Promise<FxRateRecord[]> {
    const result = await this.pool.query<FxRow>(
      `SELECT ${ROW_COLUMNS} FROM fx_effective_rates
       WHERE rate_date BETWEEN $1::date AND $2::date AND ($3::text IS NULL OR source_currency = $3)
       UNION ALL
       SELECT al.ref ->> 'rate_date', 'USD', al.ref ->> 'currency', prev.rate::text, prev.provider, false, true,
              al.created_at
       FROM data_health_alerts al
       JOIN LATERAL (
         SELECT e.rate, e.provider FROM fx_effective_rates e
         WHERE e.source_currency = 'USD' AND e.target_currency = al.ref ->> 'currency'
           AND e.rate_date < (al.ref ->> 'rate_date')::date
         ORDER BY e.rate_date DESC LIMIT 1
       ) prev ON true
       WHERE al.kind = 'fx_provisional' AND al.status = 'open' AND al.ref ? 'currency'
         AND al.ref ->> 'rate_date' BETWEEN to_char($1::date, 'YYYY-MM-DD') AND to_char($2::date, 'YYYY-MM-DD')
         AND ($3::text IS NULL OR $3 = 'USD')
       ORDER BY rate_date DESC, target_currency`,
      [filter.from, filter.to, filter.sourceCurrency ?? null],
    );
    return result.rows.map(toRecord);
  }

  async transaction<T>(work: (tx: FxTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(new PgFxTransaction(client));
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
