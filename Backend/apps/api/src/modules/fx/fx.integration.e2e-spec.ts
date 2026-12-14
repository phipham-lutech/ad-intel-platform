import { Redis } from "ioredis";
import { Pool } from "pg";

import { EVENTS_STREAM, RedisFxEventPublisher } from "./fx-event.publisher";
import { FxService } from "./fx.service";
import { PgFxRepository } from "./pg-fx-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../iam/auth/testing/database-test-lock";

import type { FxEventPublisher } from "./fx-event.publisher";
import type { DatabaseTestLock } from "../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: fx integration skipped");

// A currency code nobody else uses and a date far from real data keep these rows apart from the daily job's.
const CURRENCY = "XTS";
const DAY = "2031-05-10";
const EARLIER = "2031-05-08";
const OVERRIDE = { source_currency: "USD", target_currency: CURRENCY, rate: "25500.5" };

suite("fx rates against real Postgres and Redis", () => {
  let pool: Pool;
  let redis: Redis;
  let lock: DatabaseTestLock;
  const audit = (): void => undefined;
  const serviceWith = (events: FxEventPublisher): FxService => new FxService(new PgFxRepository(pool), events);

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM fx_daily_rates WHERE target_currency = $1", [CURRENCY]);
    await pool.query("DELETE FROM data_health_alerts WHERE ref ->> 'currency' = $1", [CURRENCY]);
  }

  async function addProviderRate(date: string, rate: string): Promise<void> {
    await pool.query(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
       VALUES ($1, 'USD', $2, $3, 'vietcombank')`,
      [date, CURRENCY, rate],
    );
  }

  async function addProvisionalAlert(date: string): Promise<void> {
    await pool.query("INSERT INTO data_health_alerts (kind, ref) VALUES ('fx_provisional', $1::jsonb)", [
      JSON.stringify({ rate_date: date, currency: CURRENCY }),
    ]);
  }

  async function fxEvents(): Promise<Record<string, unknown>[]> {
    const entries = await redis.xrevrange(EVENTS_STREAM, "+", "-", "COUNT", 200);
    const found: Record<string, unknown>[] = [];
    for (const [id, fields] of entries) {
      const payload = JSON.parse(fields[fields.indexOf("payload") + 1] ?? "{}") as Record<string, unknown>;
      if (payload.source_currency !== CURRENCY) continue;
      found.push(payload);
      await redis.xdel(EVENTS_STREAM, id);
    }
    return found.reverse();
  }

  beforeAll(async () => {
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    pool = new Pool({ connectionString: databaseUrl });
    redis = new Redis(redisUrl ?? "");
    await cleanup();
    await fxEvents();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    await fxEvents();
    redis.disconnect();
    await pool.end();
    await lock.release();
  });

  it("stores the override beside the provider row, reads it back as the rate in force and announces it", async () => {
    await addProviderRate(DAY, "25420");
    await addProvisionalAlert(DAY);
    const service = serviceWith(new RedisFxEventPublisher(redis));

    const saved = await service.override(DAY, OVERRIDE, audit);
    const listed = await service.list({ from: DAY, to: DAY, source_currency: "USD" });

    expect(saved).toMatchObject({
      rate_date: DAY,
      source_currency: "USD",
      target_currency: CURRENCY,
      rate: "25500.50000000",
      provider: "override",
      is_override: true,
      provisional: false,
    });
    const rows = await pool.query<{ is_override: boolean; rate: string }>(
      "SELECT is_override, rate::text AS rate FROM fx_daily_rates WHERE target_currency = $1 ORDER BY is_override",
      [CURRENCY],
    );
    expect(rows.rows).toEqual([
      { is_override: false, rate: "25420.00000000" },
      { is_override: true, rate: "25500.50000000" },
    ]);
    expect(listed.items.filter((item) => item.target_currency === CURRENCY)).toHaveLength(1);
    expect(listed.items.find((item) => item.target_currency === CURRENCY)).toMatchObject({
      rate: "25500.50000000",
      is_override: true,
    });
    const alert = await pool.query<{ status: string }>(
      "SELECT status FROM data_health_alerts WHERE kind = 'fx_provisional' AND ref ->> 'currency' = $1",
      [CURRENCY],
    );
    expect(alert.rows[0]?.status).toBe("resolved");
    expect(await fxEvents()).toMatchObject([
      {
        schema_version: 1,
        type: "fx.updated",
        rate_date: DAY,
        source_currency: CURRENCY,
        target_currency: "USD",
        rate: "25500.50000000",
        provider: "override",
        provisional: false,
        replaced_provisional: true,
      },
    ]);
  });

  it("updates the same override on a second call instead of adding a row", async () => {
    const service = serviceWith(new RedisFxEventPublisher(redis));

    await service.override(DAY, OVERRIDE, audit);
    await service.override(DAY, { ...OVERRIDE, rate: "25600" }, audit);

    const rows = await pool.query<{ rate: string }>(
      "SELECT rate::text AS rate FROM fx_daily_rates WHERE target_currency = $1",
      [CURRENCY],
    );
    expect(rows.rows).toEqual([{ rate: "25600.00000000" }]);
    expect(await fxEvents()).toHaveLength(2);
  });

  it("rolls the override and the alert resolution back when the event cannot be published", async () => {
    await addProvisionalAlert(DAY);
    const failing: FxEventPublisher = { publishFxUpdated: () => Promise.reject(new Error("redis down")) };

    await expect(serviceWith(failing).override(DAY, OVERRIDE, audit)).rejects.toThrow("redis down");

    const rows = await pool.query("SELECT 1 FROM fx_daily_rates WHERE target_currency = $1", [CURRENCY]);
    const alert = await pool.query<{ status: string }>(
      "SELECT status FROM data_health_alerts WHERE kind = 'fx_provisional' AND ref ->> 'currency' = $1",
      [CURRENCY],
    );
    expect(rows.rowCount).toBe(0);
    expect(alert.rows[0]?.status).toBe("open");
  });

  it("lists a day still on Provisional FX with the latest earlier rate, flagged provisional", async () => {
    await addProviderRate(EARLIER, "25400");
    await addProvisionalAlert(DAY);

    const listed = await serviceWith(new RedisFxEventPublisher(redis)).list({
      from: EARLIER,
      to: DAY,
      source_currency: undefined,
    });

    const ours = listed.items.filter((item) => item.target_currency === CURRENCY);
    expect(ours.map((item) => [item.rate_date, item.rate, item.provisional])).toEqual([
      [DAY, "25400.00000000", true],
      [EARLIER, "25400.00000000", false],
    ]);
  });

  it("rejects a rate the numeric column cannot hold before touching the database", async () => {
    await expect(
      serviceWith(new RedisFxEventPublisher(redis)).override(DAY, { ...OVERRIDE, rate: "1.123456789" }, audit),
    ).rejects.toMatchObject({ response: { code: "VALIDATION_FAILED", params: { field: "rate" } } });
  });
});
