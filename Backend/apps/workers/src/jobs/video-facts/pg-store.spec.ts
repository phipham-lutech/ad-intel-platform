import { randomUUID } from "node:crypto";

import { videoFactsSchema, type VideoFacts } from "@adintel/shared";
import { Pool } from "pg";

import { PgVideoFactsStore } from "./pg-store";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const NOW = new Date("2026-12-21T06:00:00Z");
const HOUR_MS = 60 * 60 * 1000;
const noFlag = { value: false, evidence_ms: null };

function facts(): VideoFacts {
  return videoFactsSchema.parse({
    facts_version: 1,
    analyzed_at: "2026-12-21T05:00:00Z",
    model: { provider: "gemini", model: "gemini-test" },
    input: { kind: "proxy", width: 270, height: 480, fps: 30, duration_ms: 10_000, has_audio: true, bytes: 1000 },
    language: "en",
    audio: { has_speech: true, has_voiceover: true, has_music: false, sfx_notable: false },
    transcript: [],
    on_screen_text: [],
    scenes: [],
    edit: { cut_count: 1, cuts_per_10s: 1, first_cut_ms: 500, scene_threshold: 0.3 },
    opening: {
      window_ms: 3000,
      description: "a man",
      first_frame: "face",
      first_speech_ms: null,
      first_text_ms: null,
      hook_moment_ms: null,
      hook_moment_description: null,
    },
    cta_moments: [],
    characters: [],
    proof_signals: [],
    production: {
      is_live_action: noFlag,
      is_animation: noFlag,
      is_gameplay_capture: noFlag,
      is_screen_recording: noFlag,
      is_ugc_style: noFlag,
      is_slideshow: noFlag,
      is_film_footage: noFlag,
    },
  });
}

suite("PgVideoFactsStore against Postgres", () => {
  let pool: Pool;
  let store: PgVideoFactsStore;
  let accountId: string;
  let credentialId: string;
  let appId: string;
  const tag = randomUUID().slice(0, 8);
  const creatives: string[] = [];
  const ref = (name: string) => `${tag}-${name}`;
  const sha = (n: number) => String(n).repeat(64).slice(0, 64);

  async function creativeWithVideo(name: string, spend: string, kind = "video", withCredential = true) {
    const creative = await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id", [
      name,
    ]);
    const creativeId = creative.rows[0]?.id ?? "";
    creatives.push(creativeId);
    await pool.query(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id)
       VALUES ('meta', $1, $2, $3, $4)`,
      [withCredential ? accountId : bareAccountId, ref(name), kind, creativeId],
    );
    await pool.query(
      `INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
       VALUES ('2026-12-10', $1, 'meta', $2, 'android', $3), ('2026-10-01', $1, 'meta', $2, 'android', 10000)`,
      [creativeId, appId, spend],
    );
  }

  let bareAccountId: string;

  async function candidates(): Promise<string[]> {
    const found = await store.candidates({ minSpendUsd: "200", spendSince: "2026-11-20", now: NOW, limit: 50 });
    return found.filter((item) => item.videoId.startsWith(tag)).map((item) => item.videoId);
  }

  async function stored(name: string): Promise<Record<string, unknown> | undefined> {
    const row = await pool.query<Record<string, unknown>>(
      `SELECT status, error, source, sha256, attempts, facts_version, model
         FROM creative_video_facts WHERE external_ref = $1`,
      [ref(name)],
    );
    return row.rows[0];
  }

  async function seed(name: string, status: string, error: string | null, attempts: number, ageMs: number) {
    await pool.query(
      `INSERT INTO creative_video_facts
         (platform_code, external_ref, status, error, source_updated_at, source, attempts, updated_at)
       VALUES ('meta', $1, $2, $3, $4, 'self', $5, $4)`,
      [ref(name), status, error, new Date(NOW.getTime() - ageMs), attempts],
    );
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    store = new PgVideoFactsStore(pool);
    const credential = await pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('meta', 'system_user', 'x') RETURNING id`,
    );
    credentialId = credential.rows[0]?.id ?? "";
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, credential_id)
       VALUES ('meta', $1, 'video facts test', 'USD', 'UTC', $2) RETURNING id`,
      [`act_vf_${tag}`, credentialId],
    );
    accountId = account.rows[0]?.id ?? "";
    const bare = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'video facts test no credential', 'USD', 'UTC') RETURNING id`,
      [`act_vf_bare_${tag}`],
    );
    bareAccountId = bare.rows[0]?.id ?? "";
    const app = await pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name) VALUES ($1, 'android', $1) RETURNING id",
      [`com.test.vf${tag}`],
    );
    appId = app.rows[0]?.id ?? "";

    await creativeWithVideo("top", "900");
    await creativeWithVideo("mid", "300");
    await creativeWithVideo("low", "150");
    await creativeWithVideo("image", "900", "image");
    await creativeWithVideo("no-credential", "900", "video", false);
    for (const name of [
      "ready",
      "feed-pending",
      "feed-failed",
      "failed-transient-old",
      "failed-transient-new",
      "failed-permanent-old",
      "failed-permanent-new",
      "failed-exhausted",
    ]) {
      await creativeWithVideo(name, "500");
    }
    await pool.query(
      `INSERT INTO creative_video_facts
         (platform_code, external_ref, status, facts_version, model, facts, analyzed_at, source_updated_at, source)
       VALUES ('meta', $1, 'ready', 1, 'gemini/x', '{}'::jsonb, now(), now(), 'self')`,
      [ref("ready")],
    );
    for (const [name, status] of [
      ["feed-pending", "pending"],
      ["feed-failed", "failed"],
    ] as const) {
      await pool.query(
        `INSERT INTO creative_video_facts (platform_code, external_ref, asset_id, status, source_updated_at, source)
         VALUES ('meta', $1, gen_random_uuid(), $2, now(), 'ads_management')`,
        [ref(name), status],
      );
    }
    await seed("failed-transient-old", "failed", "model_error", 1, 7 * HOUR_MS);
    await seed("failed-transient-new", "failed", "model_error", 1, 5 * HOUR_MS);
    await seed("failed-permanent-old", "failed", "too_long", 1, 8 * 24 * HOUR_MS);
    await seed("failed-permanent-new", "failed", "too_long", 1, 6 * 24 * HOUR_MS);
    await seed("failed-exhausted", "failed", "model_error", 5, 30 * 24 * HOUR_MS);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM creative_video_facts WHERE external_ref LIKE $1", [`${tag}-%`]);
    await pool.query("DELETE FROM agg_creative_daily WHERE creative_id = ANY($1::uuid[])", [creatives]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = ANY($1::uuid[])", [[accountId, bareAccountId]]);
    await pool.query("DELETE FROM creatives WHERE id = ANY($1::uuid[])", [creatives]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = ANY($1::uuid[])", [[accountId, bareAccountId]]);
    await pool.query("DELETE FROM credentials WHERE id = $1", [credentialId]);
    await pool.end();
  });

  it("picks Meta videos above the spend threshold, highest spend first, with their account credential", async () => {
    const found = await store.candidates({ minSpendUsd: "200", spendSince: "2026-11-20", now: NOW, limit: 50 });
    const mine = found.filter((item) => item.videoId.startsWith(tag));

    expect(mine[0]).toMatchObject({
      videoId: ref("top"),
      adAccountExternalId: `act_vf_${tag}`,
      credentialId,
      spendUsd: "900.000000",
    });
    expect(mine.map((item) => item.videoId)).toContain(ref("mid"));
  });

  it("leaves out low spend, images, accounts without a credential and videos whose facts are ready", async () => {
    const names = await candidates();

    for (const left of ["low", "image", "no-credential", "ready"]) expect(names).not.toContain(ref(left));
  });

  it("does not count what the Ads Management feed left pending or failed: those videos still need facts", async () => {
    const names = await candidates();

    expect(names).toEqual(expect.arrayContaining([ref("feed-pending"), ref("feed-failed")]));
  });

  it("retries a transient failure after 6 hours, a permanent one after a week, and gives up after 5", async () => {
    const names = await candidates();

    expect(names).toContain(ref("failed-transient-old"));
    expect(names).not.toContain(ref("failed-transient-new"));
    expect(names).toContain(ref("failed-permanent-old"));
    expect(names).not.toContain(ref("failed-permanent-new"));
    expect(names).not.toContain(ref("failed-exhausted"));
  });

  it("stores ready facts by the video id with the proxy hash, and finds them again by hash and version", async () => {
    const candidate = { videoId: ref("top"), adAccountExternalId: "x", credentialId, spendUsd: "900" };

    await store.saveReady(candidate, { facts: facts(), sha256: sha(1), at: NOW });

    expect(await stored("top")).toMatchObject({
      status: "ready",
      source: "self",
      sha256: sha(1),
      attempts: 0,
      facts_version: 1,
      model: "gemini-test",
    });
    expect(await store.findReadyBySha(sha(1), 1)).toEqual(facts());
    expect(await store.findReadyBySha(sha(1), 2)).toBeNull();
    expect(await store.findReadyBySha(sha(2), 1)).toBeNull();
    expect(await candidates()).not.toContain(ref("top"));
  });

  it("counts a failure of the same video and never turns ready facts back into a failure", async () => {
    const mid = { videoId: ref("mid"), adAccountExternalId: "x", credentialId, spendUsd: "300" };

    await store.saveFailed(mid, "timeout", NOW);
    await store.saveFailed(mid, "model_error", NOW);

    expect(await stored("mid")).toMatchObject({ status: "failed", error: "model_error", attempts: 2, source: "self" });

    await store.saveReady(mid, { facts: facts(), sha256: sha(3), at: NOW });
    await store.saveFailed(mid, "timeout", NOW);

    expect(await stored("mid")).toMatchObject({ status: "ready", error: null, attempts: 0 });
  });

  it("takes over a video the feed left pending and starts its attempts at 1", async () => {
    const pending = { videoId: ref("feed-pending"), adAccountExternalId: "x", credentialId, spendUsd: "500" };

    await store.saveFailed(pending, "not_permitted", NOW);

    expect(await stored("feed-pending")).toMatchObject({
      status: "failed",
      error: "not_permitted",
      attempts: 1,
      source: "self",
    });
  });
});
