import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgVideoAnalysisStore } from "./pg-store";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const NOW = new Date("2026-12-19T06:00:00Z");
const HOUR_MS = 60 * 60 * 1000;

suite("PgVideoAnalysisStore against Postgres", () => {
  let pool: Pool;
  let store: PgVideoAnalysisStore;
  let accountId: string;
  let appId: string;
  const tag = randomUUID().slice(0, 8);
  const creatives: string[] = [];
  const ref = (name: string) => `${tag}-${name}`;

  async function creativeWithVideo(name: string, spend: string, kind = "video"): Promise<string> {
    const creative = await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id", [
      name,
    ]);
    const creativeId = creative.rows[0]?.id ?? "";
    creatives.push(creativeId);
    await pool.query(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id)
       VALUES ('meta', $1, $2, $3, $4)`,
      [accountId, ref(name), kind, creativeId],
    );
    await pool.query(
      `INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
       VALUES ('2026-12-10', $1, 'meta', $2, 'android', $3), ('2026-10-01', $1, 'meta', $2, 'android', 10000)`,
      [creativeId, appId, spend],
    );
    return creativeId;
  }

  async function candidates(): Promise<string[]> {
    const found = await store.candidates({ minSpendUsd: "200", spendSince: "2026-11-20", now: NOW, limit: 50 });
    return found.filter((item) => item.videoId.startsWith(tag)).map((item) => item.videoId);
  }

  async function request(name: string, status: string, reason: string | null, checkedAgoMs: number) {
    await pool.query(
      `INSERT INTO video_analysis_requests
         (platform_code, external_ref, ad_account_external_id, request_id, status, reason, requested_at)
       VALUES ('meta', $1, 'act_1', 'r', $2, $3, $4)`,
      [ref(name), status, reason, new Date(NOW.getTime() - checkedAgoMs)],
    );
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    store = new PgVideoAnalysisStore(pool);
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'video analysis test', 'USD', 'UTC') RETURNING id`,
      [`act_va_${tag}`],
    );
    accountId = account.rows[0]?.id ?? "";
    const app = await pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name) VALUES ($1, 'android', $1) RETURNING id",
      [`com.test.va${tag}`],
    );
    appId = app.rows[0]?.id ?? "";

    await creativeWithVideo("top", "900");
    await creativeWithVideo("mid", "300");
    await creativeWithVideo("low", "150");
    await creativeWithVideo("image", "900", "image");
    for (const name of ["ready", "pending", "failed-facts", "queued", "done", "unknown-old", "unknown-new"]) {
      await creativeWithVideo(name, "500");
    }
    for (const name of ["rate-old", "rate-new", "failed-req-old", "failed-req-new"]) {
      await creativeWithVideo(name, "500");
    }
    const facts = (name: string, status: string) =>
      pool.query(
        `INSERT INTO creative_video_facts (platform_code, external_ref, asset_id, status, source_updated_at)
         VALUES ('meta', $1, gen_random_uuid(), $2, now())`,
        [ref(name), status],
      );
    await pool.query(
      `INSERT INTO creative_video_facts
         (platform_code, external_ref, asset_id, status, facts_version, model, facts, analyzed_at, source_updated_at)
       VALUES ('meta', $1, gen_random_uuid(), 'ready', 1, 'gemini/x', '{}'::jsonb, now(), now())`,
      [ref("ready")],
    );
    await facts("pending", "pending");
    await facts("failed-facts", "failed");
    await request("queued", "queued", null, 10 * HOUR_MS);
    await request("done", "done", null, 30 * 24 * HOUR_MS);
    await request("unknown-old", "rejected", "unknown_account", 25 * HOUR_MS);
    await request("unknown-new", "rejected", "unknown_account", 23 * HOUR_MS);
    await request("rate-old", "rejected", "rate_limited", 2 * HOUR_MS);
    await request("rate-new", "rejected", "rate_limited", 0.5 * HOUR_MS);
    await request("failed-req-old", "failed", "timeout", 8 * 24 * HOUR_MS);
    await request("failed-req-new", "failed", "timeout", 6 * 24 * HOUR_MS);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM video_analysis_requests WHERE external_ref LIKE $1", [`${tag}-%`]);
    await pool.query("DELETE FROM creative_video_facts WHERE external_ref LIKE $1", [`${tag}-%`]);
    await pool.query("DELETE FROM agg_creative_daily WHERE creative_id = ANY($1::uuid[])", [creatives]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM creatives WHERE id = ANY($1::uuid[])", [creatives]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.end();
  });

  it("picks Meta videos over the 30 day spend threshold, highest first, without facts or open requests", async () => {
    expect(await candidates()).toEqual([
      ref("top"),
      ref("failed-facts"),
      ref("failed-req-old"),
      ref("rate-old"),
      ref("unknown-old"),
      ref("mid"),
    ]);
  });

  it("records a request, counts attempts, and backs every POST off while the endpoint is missing", async () => {
    const top = { videoId: ref("top"), adAccountExternalId: "act_1", spendUsd: "900" };
    await store.recordRequest(top, { requestId: null, status: "rejected", reason: "endpoint_missing" }, NOW);
    expect(await store.endpointMissingSince(new Date(NOW.getTime() - 24 * HOUR_MS))).toBe(true);
    expect(await candidates()).not.toContain(ref("top"));

    await store.recordRequest(top, { requestId: "r-top", status: "queued", reason: null }, NOW);
    const row = await pool.query(
      "SELECT request_id, status, reason, attempts, checked_at FROM video_analysis_requests WHERE external_ref = $1",
      [ref("top")],
    );
    expect(row.rows).toEqual([{ request_id: "r-top", status: "queued", reason: null, attempts: 2, checked_at: null }]);
  });

  it("lists queued requests not checked for an hour and updates only open ones", async () => {
    const due = (await store.duePolls(NOW, 50)).filter((item) => item.videoId.startsWith(tag));
    expect(due).toEqual([{ videoId: ref("queued"), requestId: "r" }]);

    await store.recordCheck(
      due[0] ?? { videoId: "", requestId: "" },
      { status: "failed", reason: "not_permitted" },
      NOW,
    );
    const row = await pool.query(
      "SELECT status, reason, checked_at FROM video_analysis_requests WHERE external_ref = $1",
      [ref("queued")],
    );
    expect(row.rows).toEqual([{ status: "failed", reason: "not_permitted", checked_at: NOW }]);
  });
});
