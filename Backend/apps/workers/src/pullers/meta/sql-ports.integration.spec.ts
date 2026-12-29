import { randomUUID } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";
import { Pool, type PoolClient } from "pg";

import { SqlAccountDirectory, SqlCredentialSource, SqlFxLookup, SqlWatermarkStore } from "./sql-ports";
import { buildMetaPullHandler } from "./wiring";
import { lockFxRates, unlockFxRates } from "../../jobs/fx/testing/fx-rates-lock";

import type { IngestInput } from "../../runtime/ingest-pipeline";
import type { PullContext } from "../../runtime/pull-processor";
import type { FetchLike } from "@adintel/platform-clients";

const url = process.env.META_PULL_TEST_DATABASE_URL;
const suite = url === undefined ? describe.skip : describe;

const cipher = new SecretCipher(Buffer.alloc(32, 5).toString("base64"));

suite("meta puller SQL adapters on a real Postgres (needs META_PULL_TEST_DATABASE_URL with migrations)", () => {
  const pool = new Pool({ connectionString: url ?? "" });
  let fxLock: PoolClient;
  const externalId = `act_${String(Date.now())}${String(Math.floor(Math.random() * 1000))}`;
  let credentialId = "";
  let accountId = "";
  const date = "2031-05-06";

  beforeAll(async () => {
    fxLock = await lockFxRates(pool);
    const secret = cipher.encrypt(
      JSON.stringify({ access_token: "tok_it", app_id: "9900000099", app_secret: "secret_it" }),
    );
    const credential = await pool.query(
      `INSERT INTO credentials (platform_code, kind, secret_enc, meta)
       VALUES ('meta', 'system_user', $1, $2) RETURNING id::text AS id`,
      [secret, JSON.stringify({ app_id: "9900000099" })],
    );
    credentialId = (credential.rows[0] as { id: string }).id;
    const account = await pool.query(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, credential_id)
       VALUES ('meta', $1, 'Integration account', 'VND', 'Asia/Ho_Chi_Minh', true, $2) RETURNING id::text AS id`,
      [externalId, credentialId],
    );
    accountId = (account.rows[0] as { id: string }).id;
  });

  afterAll(async () => {
    await pool.query("DELETE FROM ingestion_watermarks WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.query("DELETE FROM credentials WHERE id = $1", [credentialId]);
    await pool.query("DELETE FROM fx_daily_rates WHERE rate_date = $1", [date]);
    await unlockFxRates(fxLock);
    await pool.end();
  });

  it("finds the account and decrypts the credential it points to", async () => {
    const account = await new SqlAccountDirectory(pool).find(externalId);
    expect(account).toMatchObject({
      id: accountId,
      externalId,
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      isTracked: true,
      credentialId,
    });
    const credentials = new SqlCredentialSource(pool, (stored) => cipher.decrypt(stored));
    expect(await credentials.load(credentialId)).toEqual({
      status: "active",
      credential: { token: "tok_it", appId: "9900000099", appSecret: "secret_it" },
      secretEnc: expect.stringMatching(/^v1:/) as string,
    });
    expect(await new SqlAccountDirectory(pool).find("act_does_not_exist")).toBeNull();
  });

  it("opens pending watermarks, one row per hour, and never pulls an existing row back to pending", async () => {
    const store = new SqlWatermarkStore(pool);
    await store.markPending({
      adAccountId: accountId,
      reportingDate: date,
      hours: [3, 4, 5],
      kind: "delivery",
      hourlyUnavailable: false,
    });
    await pool.query(
      `UPDATE ingestion_watermarks SET status = 'ok'
       WHERE ad_account_id = $1 AND reporting_date = $2 AND reporting_hour = 4`,
      [accountId, date],
    );
    await store.markPending({
      adAccountId: accountId,
      reportingDate: date,
      hours: [3, 4, 5, 6],
      kind: "delivery",
      hourlyUnavailable: false,
    });
    const rows = await pool.query(
      `SELECT reporting_hour, status, kind, source FROM ingestion_watermarks
       WHERE ad_account_id = $1 AND reporting_date = $2 ORDER BY reporting_hour`,
      [accountId, date],
    );
    expect(rows.rows).toEqual([
      { reporting_hour: 3, status: "pending", kind: "delivery", source: "meta" },
      { reporting_hour: 4, status: "ok", kind: "delivery", source: "meta" },
      { reporting_hour: 5, status: "pending", kind: "delivery", source: "meta" },
      { reporting_hour: 6, status: "pending", kind: "delivery", source: "meta" },
    ]);
  });

  it("opens a day level watermark on hour zero with hourly_unavailable, and a structure watermark", async () => {
    const store = new SqlWatermarkStore(pool);
    await store.markPending({
      adAccountId: accountId,
      reportingDate: "2031-05-07",
      hours: [0],
      kind: "delivery",
      hourlyUnavailable: true,
    });
    await store.markPending({
      adAccountId: accountId,
      reportingDate: "2031-05-07",
      hours: [0],
      kind: "structure",
      hourlyUnavailable: false,
    });
    const rows = await pool.query(
      `SELECT kind, reporting_hour, hourly_unavailable FROM ingestion_watermarks
       WHERE ad_account_id = $1 AND reporting_date = '2031-05-07' ORDER BY kind`,
      [accountId],
    );
    expect(rows.rows).toEqual([
      { kind: "delivery", reporting_hour: 0, hourly_unavailable: true },
      { kind: "structure", reporting_hour: 0, hourly_unavailable: false },
    ]);
  });

  it("knows an official FX rate only when one exists for the Reporting Date itself", async () => {
    const fx = new SqlFxLookup(pool);
    expect(await fx.hasOfficialRate("VND", date)).toBe(false);
    await pool.query(
      `INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
       VALUES ($1, 'USD', 'VND', 25400, 'vietcombank')`,
      [date],
    );
    expect(await fx.hasOfficialRate("VND", date)).toBe(true);
    expect(await fx.hasOfficialRate("VND", "2031-05-07")).toBe(false);
    expect(await fx.hasOfficialRate("THB", date)).toBe(false);
  });

  it("marks an active credential as error once, keeps the Meta error reference and stops loading it", async () => {
    const credentials = new SqlCredentialSource(pool, (stored) => cipher.decrypt(stored));
    const lookup = await credentials.load(credentialId);
    const failure = {
      at: new Date("2026-12-13T05:00:00.000Z"),
      message: "Error validating access token",
      secretEnc: lookup.status === "active" ? lookup.secretEnc : "",
      ref: { code: 190, subcode: 463, fbtraceId: randomUUID().slice(0, 8), httpStatus: 400, kind: "AUTH" as const },
    };
    await credentials.markFailed(credentialId, { ...failure, secretEnc: "v1:replaced-meanwhile" });
    expect(await credentials.load(credentialId)).toMatchObject({ status: "active" });
    await credentials.markFailed(credentialId, failure);
    await credentials.markFailed(credentialId, { ...failure, message: "second report must not overwrite the first" });
    const row = await pool.query("SELECT status, meta FROM credentials WHERE id = $1", [credentialId]);
    const stored = row.rows[0] as { status: string; meta: Record<string, unknown> };
    expect(stored.status).toBe("error");
    expect(stored.meta).toMatchObject({
      app_id: "9900000099",
      last_error_code: "META_190",
      last_error: { message: "Error validating access token", code: 190, subcode: 463, kind: "AUTH", http_status: 400 },
    });
    expect(await credentials.load(credentialId)).toEqual({ status: "unusable", reason: "error" });
  });

  it("runs a whole delivery pull through the SQL ports with a faked Graph API", async () => {
    await pool.query("UPDATE credentials SET status = 'active', meta = $2 WHERE id = $1", [
      credentialId,
      JSON.stringify({ app_id: "9900000099" }),
    ]);
    const ingested: IngestInput[] = [];
    const fetchImpl: FetchLike = () =>
      Promise.resolve(new Response(JSON.stringify({ data: [{ ad_id: "1", spend: "10" }], paging: {} })));
    const handler = buildMetaPullHandler({
      sql: pool,
      decrypt: (stored) => cipher.decrypt(stored),
      fetchImpl,
      now: () => new Date("2031-05-08T05:00:00.000Z"),
    });
    const context = {
      job: {},
      signal: new AbortController().signal,
      takeToken: () => Promise.resolve(),
      ingest: (input: IngestInput) => {
        ingested.push(input);
        return Promise.resolve({ status: "published" as const, sha256: "a".repeat(64), r2Key: "k", streamId: "1-0" });
      },
    } as unknown as PullContext;
    const outcome = await handler(
      { platform: "meta", accountId: externalId, date: "2031-05-07", kind: "delivery" },
      context,
    );
    expect(outcome).toMatchObject({ status: "ingested", rows: 1 });
    expect(ingested[0]).toMatchObject({ accountId: externalId, kind: "delivery", fxProvisional: true });
    expect(ingested[0]?.hours).toHaveLength(24);
    const marks = await pool.query(
      `SELECT count(*)::int AS n FROM ingestion_watermarks
       WHERE ad_account_id = $1 AND reporting_date = '2031-05-07' AND kind = 'delivery'`,
      [accountId],
    );
    expect(marks.rows[0]).toEqual({ n: 24 });
  });
});
