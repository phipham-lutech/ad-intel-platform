import { randomUUID } from "node:crypto";

import { FxSourceError, type FxQuote } from "@adintel/platform-clients";
import { Pool, type PoolClient } from "pg";

import { runFxDaily, type FxDailyDeps } from "./fx-daily";
import { PgFxRateStore } from "./pg-fx-store";
import { lockFxRates, unlockFxRates } from "./testing/fx-rates-lock";
import { RecordingFxEvents } from "./testing/memory-fx-store";

import type { FxQuoteFetcher } from "./types";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
if (!url) console.warn("TEST_DATABASE_URL not set: PgFxRateStore integration tests are skipped");

const RUN_AT = new Date("2026-12-13T17:05:00Z");
const TODAY = "2026-12-14";
const EARLIER = "2026-12-12";
const CURRENCY = "ZZ".concat(String.fromCharCode(65 + (Date.now() % 26)));

function quote(source: FxQuote["source"], rate: string): FxQuoteFetcher {
  return (currency) =>
    Promise.resolve({ source, basis: "mid", currency, units_per_usd: rate, rate_to_usd: "0", as_of: null });
}

const failing: FxQuoteFetcher = () => Promise.reject(new FxSourceError("FX_SOURCE_UNAVAILABLE"));

suite("PgFxRateStore against Postgres", () => {
  let pool: Pool;
  let lockClient: PoolClient;
  let store: PgFxRateStore;
  let events: RecordingFxEvents;
  let accountId: string;

  function deps(overrides: Partial<FxDailyDeps>): FxDailyDeps {
    return {
      store,
      events,
      vietcombank: quote("vietcombank", "26170.00"),
      openErApi: quote("open_er_api", "26100.5"),
      clock: () => RUN_AT,
      ...overrides,
    };
  }

  async function rows(): Promise<{ rate_date: string; rate: string; provider: string; is_override: boolean }[]> {
    const result = await pool.query<{ rate_date: string; rate: string; provider: string; is_override: boolean }>(
      `SELECT to_char(rate_date, 'YYYY-MM-DD') AS rate_date, rate::text, provider, is_override
         FROM fx_daily_rates WHERE target_currency = $1 ORDER BY rate_date, is_override`,
      [CURRENCY],
    );
    return result.rows;
  }

  async function alerts(): Promise<{ status: string; rate_date: string }[]> {
    const result = await pool.query<{ status: string; rate_date: string }>(
      `SELECT status, ref->>'rate_date' AS rate_date FROM data_health_alerts
        WHERE kind = 'fx_provisional' AND ref->>'currency' = $1 ORDER BY 2`,
      [CURRENCY],
    );
    return result.rows;
  }

  async function clean(): Promise<void> {
    await pool.query("DELETE FROM fx_daily_rates WHERE target_currency = $1", [CURRENCY]);
    await pool.query("DELETE FROM data_health_alerts WHERE kind = 'fx_provisional' AND ref->>'currency' = $1", [
      CURRENCY,
    ]);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    lockClient = await lockFxRates(pool);
    store = new PgFxRateStore(pool);
    accountId = randomUUID();
    await pool.query(
      `INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone, is_tracked)
       VALUES ($1, (SELECT code FROM ad_platforms LIMIT 1), $2, 'fx-002', $3, 'Asia/Ho_Chi_Minh', true)`,
      [accountId, `fx002-${accountId}`, CURRENCY],
    );
  });

  beforeEach(async () => {
    events = new RecordingFxEvents();
    await clean();
  });

  afterAll(async () => {
    await clean();
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await unlockFxRates(lockClient);
    await pool.end();
  });

  it("lists the currencies of tracked Ad Accounts", async () => {
    await expect(store.trackedCurrencies()).resolves.toContain(CURRENCY);
    await pool.query("UPDATE ad_accounts SET is_tracked = false WHERE id = $1", [accountId]);
    await expect(store.trackedCurrencies()).resolves.not.toContain(CURRENCY);
    await pool.query("UPDATE ad_accounts SET is_tracked = true WHERE id = $1", [accountId]);
  });

  it("writes the Vietcombank rate as USD to currency with is_override false", async () => {
    await runFxDaily(deps({}));
    expect(await rows()).toEqual([
      { rate_date: TODAY, rate: "26170.00000000", provider: "vietcombank", is_override: false },
    ]);
    expect(events.notices).toEqual([
      {
        rateDate: TODAY,
        currency: CURRENCY,
        rate: "26170.00000000",
        provider: "vietcombank",
        replacedProvisional: false,
      },
    ]);
  });

  it("records open_er_api as the provider when Vietcombank fails", async () => {
    await runFxDaily(deps({ vietcombank: failing }));
    expect((await rows()).map((row) => row.provider)).toEqual(["open_er_api"]);
  });

  it("raises one open fx_provisional alert and writes no rate when both sources fail", async () => {
    await runFxDaily(deps({ vietcombank: failing, openErApi: failing }));
    await runFxDaily(deps({ vietcombank: failing, openErApi: failing }));
    expect(await rows()).toEqual([]);
    expect(await alerts()).toEqual([{ status: "open", rate_date: TODAY }]);
    expect(events.notices).toEqual([]);
  });

  it("keeps an admin override of the same day and gives the provider row beside it", async () => {
    await pool.query(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override)
       VALUES ($1, 'USD', $2, 25500, 'admin', true)`,
      [TODAY, CURRENCY],
    );
    await runFxDaily(deps({}));
    await runFxDaily(deps({ vietcombank: quote("vietcombank", "27000") }));
    expect(await rows()).toEqual([
      { rate_date: TODAY, rate: "26170.00000000", provider: "vietcombank", is_override: false },
      { rate_date: TODAY, rate: "25500.00000000", provider: "admin", is_override: true },
    ]);
    const effective = await pool.query("SELECT rate::text FROM fx_effective_rates WHERE target_currency = $1", [
      CURRENCY,
    ]);
    expect(effective.rows).toEqual([{ rate: "25500.00000000" }]);
    expect(events.notices).toEqual([]);
  });

  it("resolves the alert and marks replaced_provisional when an official rate arrives later", async () => {
    await store.raiseProvisional({ rateDate: EARLIER, currency: CURRENCY });
    await runFxDaily(deps({}));
    expect(await alerts()).toEqual([{ status: "resolved", rate_date: EARLIER }]);
    const replaced = events.notices.find((notice) => notice.rateDate === EARLIER);
    expect(replaced?.replacedProvisional).toBe(true);
    expect((await rows()).map((row) => row.rate_date)).toEqual([EARLIER, TODAY]);
  });

  it("rolls the rate back and keeps the alert open when fx.updated fails, so the retry announces it", async () => {
    await store.raiseProvisional({ rateDate: EARLIER, currency: CURRENCY });
    let failures = 1;
    const flaky: FxDailyDeps["events"] = {
      publishFxUpdated: async (notice) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("XADD failed");
        }
        await events.publishFxUpdated(notice);
      },
    };
    await expect(runFxDaily(deps({ events: flaky }))).rejects.toThrow("XADD failed");
    expect(await rows()).toEqual([]);
    expect(await alerts()).toEqual([{ status: "open", rate_date: EARLIER }]);
    await runFxDaily(deps({ events: flaky }));
    expect(await alerts()).toEqual([{ status: "resolved", rate_date: EARLIER }]);
    expect(events.notices.find((notice) => notice.rateDate === EARLIER)?.replacedProvisional).toBe(true);
    expect((await rows()).map((row) => row.rate_date)).toEqual([EARLIER, TODAY]);
  });

  it("does not raise an alert for a day that already has a rate", async () => {
    await runFxDaily(deps({}));
    await expect(store.raiseProvisional({ rateDate: TODAY, currency: CURRENCY })).resolves.toBe(false);
  });
});
