import { randomInt } from "node:crypto";

import { Pool, type PoolClient } from "pg";

import { PgGoogleStore, sqlClientOf, type SqlClient } from "./pg-store";
import { lockFxRates, unlockFxRates } from "../../jobs/fx/testing/fx-rates-lock";

interface Call {
  text: string;
  values: readonly unknown[] | undefined;
}

function fakeSql(rows: Record<string, unknown>[] = []): { sql: SqlClient; calls: Call[] } {
  const calls: Call[] = [];
  const sql: SqlClient = {
    query: (text, values) => {
      calls.push({ text, values });
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  return { sql, calls };
}

const ROW = {
  ad_account_id: "22222222-2222-4222-8222-222222222222",
  external_id: "9900000002",
  currency: "USD",
  timezone: "Asia/Ho_Chi_Minh",
  is_tracked: true,
  credential_id: "11111111-1111-4111-8111-111111111111",
  credential_status: "active",
  secret_enc: "v1:iv:tag:ct",
  meta: { login_customer_id: "7837843880" },
};

describe("PgGoogleStore", () => {
  it("loads an Ad Account with its credential by platform and external id", async () => {
    const { sql, calls } = fakeSql([ROW]);
    const account = await new PgGoogleStore(sql).findAccount("9900000002");

    expect(calls[0]?.values).toEqual(["google", "9900000002"]);
    expect(account).toEqual({
      adAccountId: ROW.ad_account_id,
      externalId: "9900000002",
      currency: "USD",
      timezone: "Asia/Ho_Chi_Minh",
      isTracked: true,
      credential: { id: ROW.credential_id, status: "active", secretEnc: "v1:iv:tag:ct", meta: ROW.meta },
    });
  });

  it("returns no credential for an Ad Account that has none and null for an unknown one", async () => {
    const bare = { ...ROW, credential_id: null, credential_status: null, secret_enc: null, meta: null };
    expect((await new PgGoogleStore(fakeSql([bare]).sql).findAccount("1"))?.credential).toBeNull();
    expect(await new PgGoogleStore(fakeSql([]).sql).findAccount("2")).toBeNull();
  });

  it("flags only an active credential as error and records the platform code", async () => {
    const { sql, calls } = fakeSql();
    await new PgGoogleStore(sql).markCredentialError("cred-1", "GOOGLE_KEY_REJECTED");
    expect(calls[0]?.text).toMatch(/SET status = 'error'/);
    expect(calls[0]?.text).toMatch(/AND status = 'active'/);
    expect(calls[0]?.values).toEqual(["cred-1", "GOOGLE_KEY_REJECTED"]);
  });

  it("asks fx_effective_rates for the USD rate of the currency on the date", async () => {
    const found = fakeSql([{ found: 1 }]);
    expect(await new PgGoogleStore(found.sql).hasOfficialFxRate("VND", "2026-12-12")).toBe(true);
    expect(found.calls[0]?.values).toEqual(["2026-12-12", "VND"]);
    expect(await new PgGoogleStore(fakeSql([]).sql).hasOfficialFxRate("VND", "2026-12-12")).toBe(false);
  });

  it("inserts pending watermarks that never overwrite an existing one", async () => {
    const { sql, calls } = fakeSql();
    await new PgGoogleStore(sql).markPending({
      adAccountId: ROW.ad_account_id,
      reportingDate: "2026-12-12",
      hours: [0, 1, 2],
      kind: "delivery",
      fxProvisional: true,
      hourlyUnavailable: false,
    });
    expect(calls[0]?.text).toMatch(
      /ON CONFLICT \(source, account_ref, reporting_date, reporting_hour, kind\) DO NOTHING/,
    );
    expect(calls[0]?.values).toEqual(["google", ROW.ad_account_id, "2026-12-12", [0, 1, 2], "delivery", true, false]);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePg = databaseUrl ? describe : describe.skip;

if (!databaseUrl) {
  console.warn("TEST_DATABASE_URL not set: PgGoogleStore integration tests are skipped");
}

interface WatermarkRow {
  hour: number;
  status: string;
  fx: boolean;
  day: boolean;
}

describePg("PgGoogleStore against Postgres", () => {
  const externalId = `99${String(randomInt(10_000_000, 99_999_999))}`;
  const fxDate = `2099-${String(randomInt(1, 13)).padStart(2, "0")}-${String(randomInt(1, 29)).padStart(2, "0")}`;
  let pool: Pool;
  let fxLock: PoolClient;
  let store: PgGoogleStore;
  let credentialId = "";
  let adAccountId = "";

  async function watermarks(kind: string): Promise<WatermarkRow[]> {
    const result = await pool.query<WatermarkRow>(
      `SELECT reporting_hour AS hour, status, fx_provisional AS fx, hourly_unavailable AS day
       FROM ingestion_watermarks WHERE ad_account_id = $1::uuid AND kind = $2 ORDER BY reporting_date, reporting_hour`,
      [adAccountId, kind],
    );
    return result.rows;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    fxLock = await lockFxRates(pool);
    store = new PgGoogleStore(sqlClientOf(pool));
    const credential = await pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc, meta)
       VALUES ('google', 'service_account', 'v1:iv:tag:ct', '{"login_customer_id": "7837843880"}'::jsonb)
       RETURNING id::text AS id`,
    );
    credentialId = credential.rows[0]?.id ?? "";
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, credential_id)
       VALUES ('google', $1, 'ING-004 test', 'VND', 'Asia/Ho_Chi_Minh', true, $2::uuid) RETURNING id::text AS id`,
      [externalId, credentialId],
    );
    adAccountId = account.rows[0]?.id ?? "";
  });

  afterAll(async () => {
    await pool.query("DELETE FROM ingestion_watermarks WHERE ad_account_id = $1::uuid", [adAccountId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1::uuid", [adAccountId]);
    await pool.query("DELETE FROM credentials WHERE id = $1::uuid", [credentialId]);
    await pool.query("DELETE FROM fx_daily_rates WHERE rate_date = $1::date AND target_currency = 'VND'", [fxDate]);
    await unlockFxRates(fxLock);
    await pool.end();
  });

  it("loads the Ad Account with its credential, and null for an unknown one", async () => {
    const account = await store.findAccount(externalId);
    expect(account).toMatchObject({
      adAccountId,
      externalId,
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      isTracked: true,
      credential: {
        id: credentialId,
        status: "active",
        secretEnc: "v1:iv:tag:ct",
        meta: { login_customer_id: "7837843880" },
      },
    });
    expect(await store.findAccount("0000000000")).toBeNull();
  });

  it("writes pending watermarks, leaves an ok hour alone and adds only the hours that are new", async () => {
    const base = { adAccountId, reportingDate: "2026-12-12", kind: "delivery" as const, hourlyUnavailable: false };
    await store.markPending({ ...base, hours: [0, 1, 2], fxProvisional: true });
    await pool.query(
      `UPDATE ingestion_watermarks SET status = 'ok'
       WHERE ad_account_id = $1::uuid AND kind = 'delivery' AND reporting_hour = 1`,
      [adAccountId],
    );
    await store.markPending({ ...base, hours: [1, 2, 3], fxProvisional: false });

    expect(await watermarks("delivery")).toEqual([
      { hour: 0, status: "pending", fx: true, day: false },
      { hour: 1, status: "ok", fx: true, day: false },
      { hour: 2, status: "pending", fx: true, day: false },
      { hour: 3, status: "pending", fx: false, day: false },
    ]);
  });

  it("writes the structure watermark on hour 0 and flags a day level backfill hourly_unavailable", async () => {
    await store.markPending({
      adAccountId,
      reportingDate: "2026-12-12",
      hours: [0],
      kind: "structure",
      fxProvisional: false,
      hourlyUnavailable: false,
    });
    await store.markPending({
      adAccountId,
      reportingDate: "2026-10-01",
      hours: [0],
      kind: "delivery",
      fxProvisional: false,
      hourlyUnavailable: true,
    });
    expect(await watermarks("structure")).toEqual([{ hour: 0, status: "pending", fx: false, day: false }]);
    const backfill = (await watermarks("delivery")).find((row) => row.day);
    expect(backfill).toEqual({ hour: 0, status: "pending", fx: false, day: true });
  });

  it("flags an active credential as error with the platform code, and does not touch it again", async () => {
    await store.markCredentialError(credentialId, "GOOGLE_KEY_REJECTED");
    await store.markCredentialError(credentialId, "SOMETHING_ELSE");
    const row = await pool.query<{ status: string; meta: Record<string, unknown> }>(
      "SELECT status, meta FROM credentials WHERE id = $1::uuid",
      [credentialId],
    );
    expect(row.rows[0]).toEqual({
      status: "error",
      meta: {
        login_customer_id: "7837843880",
        last_error_code: "GOOGLE_KEY_REJECTED",
        last_error: {
          code: "GOOGLE_KEY_REJECTED",
          at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string,
        },
      },
    });
    expect((await store.findAccount(externalId))?.credential?.status).toBe("error");
  });

  it("knows whether an official USD rate exists for the currency on the date", async () => {
    expect(await store.hasOfficialFxRate("VND", fxDate)).toBe(false);
    await pool.query(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
       VALUES ($1::date, 'USD', 'VND', 25420, 'test')`,
      [fxDate],
    );
    expect(await store.hasOfficialFxRate("VND", fxDate)).toBe(true);
  });
});
