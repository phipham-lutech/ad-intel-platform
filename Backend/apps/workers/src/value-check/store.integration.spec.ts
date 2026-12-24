import { PgValueCheckStore } from "./store";
import {
  connectTestPool,
  describePostgres,
  PostgresFixtures,
  type SeededAccount,
} from "../scheduler/testing/postgres-test-kit";

import type { Pool } from "pg";

const DATE = "2026-12-12";
const NOW = Date.parse("2026-12-12T03:00:00Z");
const totals = (spend: number) => ({ spend, impressions: 0, clicks: 0 });

describePostgres("PgValueCheckStore on Postgres (needs TEST_DATABASE_URL with every migration applied)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let store: PgValueCheckStore;
  const accounts: string[] = [];

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    store = new PgValueCheckStore(pool);
    await fixtures.exclusive();
    await pool.query("SELECT ensure_fact_partitions($1::date, $1::date)", [DATE]);
  }, 130_000);

  afterAll(async () => {
    const campaigns = "SELECT id FROM campaigns WHERE ad_account_id = ANY($1::uuid[])";
    await pool.query(`DELETE FROM fact_delivery_hourly WHERE campaign_id IN (${campaigns})`, [accounts]);
    await pool.query(`DELETE FROM ads WHERE campaign_id IN (${campaigns})`, [accounts]);
    await pool.query("DELETE FROM campaigns WHERE ad_account_id = ANY($1::uuid[])", [accounts]);
    await fixtures.cleanup();
    await pool.end();
  });

  const seeded = async (): Promise<SeededAccount> => {
    const account = await fixtures.account("meta");
    accounts.push(account.id);
    return account;
  };

  const addFact = async (account: SeededAccount, name: string, hour: number, spend: number): Promise<void> => {
    await pool.query(
      `WITH campaign AS (
         INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status)
         VALUES ('meta', $1, $2, $2, 'ACTIVE') RETURNING id
       ), ad AS (
         INSERT INTO ads (campaign_id, external_id, name, status)
         SELECT id, $2, $2, 'ACTIVE' FROM campaign RETURNING id, campaign_id
       )
       INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
         spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks, all_clicks)
       SELECT $3::date, $4, id, campaign_id, 'meta', $5, 'USD', 1, $5, 100, 3, 7 FROM ad`,
      [account.id, `${account.externalId}-${name}`, DATE, hour, spend],
    );
  };

  it("adds up the facts of every hour of one Ad Account, with zeros for an hour without facts", async () => {
    const account = await seeded();
    const other = await seeded();
    await fixtures.fillWatermarks(account, DATE, DATE, [4, 5], "ok");
    await addFact(account, "one", 4, 1.5);
    await addFact(account, "two", 4, 2.25);
    await addFact(other, "one", 4, 100);
    await pool.query(
      `UPDATE ingestion_watermarks SET last_synced_at = '2026-12-12T01:00:00Z', checked_at = '2026-12-12T02:00:00Z'
       WHERE ad_account_id = $1`,
      [account.id],
    );

    const day = await store.day(account.id, DATE);

    const base = { status: "ok", dayLevel: false, syncedAtMs: Date.parse("2026-12-12T02:00:00Z") };
    expect(day?.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(day?.hours.toSorted((left, right) => left.hour - right.hour)).toEqual([
      { hour: 4, ...base, spend: 3.75, impressions: 200, clicks: 14 },
      { hour: 5, ...base, spend: 0, impressions: 0, clicks: 0 },
    ]);
    expect(await store.day(other.id, DATE)).toBeNull();
  });

  it("keeps the newest check of an Ad Account day", async () => {
    const account = await seeded();
    const check = {
      adAccountId: account.id,
      date: DATE,
      checkedAtMs: NOW,
      comparison: { platform: totals(5), stored: totals(3), mismatched: ["spend" as const] },
      repairs: 1,
      repairedAtMs: NOW,
    };
    const fine = { platform: totals(5), stored: totals(5), mismatched: [] };
    await store.record(check);
    await store.record({ ...check, checkedAtMs: NOW - 1, comparison: fine, repairs: 0, repairedAtMs: null });
    const mine = async () => (await store.checks(DATE, DATE)).filter(({ adAccountId }) => adAccountId === account.id);
    expect(await mine()).toEqual([
      { adAccountId: account.id, date: DATE, checkedAtMs: NOW, mismatched: ["spend"], repairs: 1, repairedAtMs: NOW },
    ]);
    await store.record({ ...check, checkedAtMs: NOW + 1, comparison: fine, repairs: 0, repairedAtMs: null });
    expect(await mine()).toMatchObject([{ mismatched: [], repairs: 0, repairedAtMs: null }]);
  });
});
