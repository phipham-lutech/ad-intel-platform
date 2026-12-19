import type { Pool, PoolClient } from "pg";

// fx_daily_rates is written and deleted by several specs at once, and each one scans the whole table. Every spec that
// touches it holds this advisory lock on its own connection for the whole suite, so they run one after another.
export const FX_RATES_LOCK_KEY = 70_011;

export async function lockFxRates(pool: Pool): Promise<PoolClient> {
  const client = await pool.connect();
  await client.query("SELECT pg_advisory_lock($1)", [FX_RATES_LOCK_KEY]);
  return client;
}

export async function unlockFxRates(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_unlock($1)", [FX_RATES_LOCK_KEY]);
  client.release();
}
