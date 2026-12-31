import { randomUUID } from "node:crypto";

import { DefaultLlmGateway, SqlLlmStore } from "@adintel/llm-gateway";
import { CREATIVE_ATTRIBUTES } from "@adintel/shared";
import { Pool } from "pg";

import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { PgAiAttributeStore } from "./pg-ai-attribute-store";
import { PROMPT_VERSIONS, THUMBNAIL_PROMPT_VERSION, VIDEO_FACTS_PROMPT_VERSION } from "./prompt";
import { FAKE_CONFIG, ScriptedProvider, VIDEO_FACTS, okThumbnail } from "./testing/fakes";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgAiAttributeStore integration tests are skipped");

const NOW = new Date("2026-12-14T03:00:00Z");
const RUN = randomUUID().slice(0, 8);

suite("PgAiAttributeStore and runAiAttributes against Postgres", () => {
  let pool: Pool;
  let store: PgAiAttributeStore;
  let provider: ScriptedProvider;
  let gateway: DefaultLlmGateway;
  let appId: string;
  let accountId: string;
  let formulaId: string;
  const creativeIds: string[] = [];
  const ids: Record<string, string> = {};
  const platform = "meta";

  async function creative(
    key: string,
    options: {
      spend?: string;
      thumbnail?: boolean | string;
      manual?: string[];
      ai?: [string, string, string][];
      name?: string;
    } = {},
  ): Promise<void> {
    const id = randomUUID();
    ids[key] = id;
    creativeIds.push(id);
    await pool.query("INSERT INTO creatives (id, display_name) VALUES ($1, $2)", [
      id,
      options.name ?? `ai005-${RUN}-${key}`,
    ]);
    if (options.thumbnail !== false) {
      await pool.query(
        `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, creative_id)
         VALUES ($1, $2, $3, 'image', $4, $5)`,
        [
          platform,
          accountId,
          `ai005-${RUN}-${key}`,
          typeof options.thumbnail === "string" ? options.thumbnail : `https://cdn.example/${RUN}/${key}.png`,
          id,
        ],
      );
    }
    if (options.spend !== undefined) {
      await pool.query(
        `INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
         VALUES ('2026-12-10', $1, $2, $3, 'android', $4)`,
        [id, platform, appId, options.spend],
      );
    }
    for (const attribute of options.manual ?? []) {
      const value = attribute === "hook_seconds" ? "2" : attribute === "aspect_ratio" ? "1x1" : "ugc";
      await pool.query(
        `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
         VALUES ($1, $2, 'manual', $3, 1)`,
        [id, attribute, value],
      );
    }
    for (const [attribute, value, confidence] of options.ai ?? []) {
      await pool.query(
        `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
         VALUES ($1, $2, 'ai', $3, $4)`,
        [id, attribute, value, confidence],
      );
    }
  }

  async function evaluate(key: string, date: string, label: string): Promise<void> {
    await pool.query(
      `INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, formula_version_id,
         peer_group_key, peer_size, score, label, inputs_hash)
       VALUES ($1, 'creative', $2, $3, 'android', $4, 'd7', $5, 'pg', 5, 50, $6, 'h')`,
      [date, ids[key], appId, platform, formulaId, label],
    );
  }

  function deps(overrides: Partial<AiAttributesDeps> = {}): AiAttributesDeps {
    return {
      store,
      gateway,
      fetchThumbnail: okThumbnail,
      clock: () => NOW,
      config: { batchSize: 1000 },
      ...overrides,
    };
  }

  async function mine(): Promise<string[]> {
    const candidates = await store.pickCandidates({
      minSpendUsd: "200",
      limit: 1000,
      now: NOW,
      promptVersions: PROMPT_VERSIONS,
      maxFailedAttempts: 3,
      retryAfterMs: 6 * 3600_000,
      providerRetryAfterMs: 30 * 60_000,
    });
    const byId = new Map(Object.entries(ids).map(([key, id]) => [id, key]));
    return candidates.flatMap((candidate) => byId.get(candidate.creativeId) ?? []).sort();
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    store = new PgAiAttributeStore(pool);
    provider = new ScriptedProvider();
    const sql = new SqlLlmStore(pool);
    gateway = new DefaultLlmGateway({ config: FAKE_CONFIG, adapters: [provider], runs: sql, budgets: sql });
    appId = randomUUID();
    await pool.query(
      "INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1, $2, 'android', 'ai005', 'iaa')",
      [appId, `com.ai005.${RUN}`],
    );
    accountId = randomUUID();
    await pool.query(
      `INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone)
       VALUES ($1, $2, $3, 'ai005', 'USD', 'Asia/Ho_Chi_Minh')`,
      [accountId, platform, `ai005-${RUN}`],
    );
    formulaId = randomUUID();
    await pool.query(
      `INSERT INTO formula_versions (id, app_id, os, weights, thresholds, status)
       VALUES ($1, $2, 'android',
         '{"rev":0.2,"acq":0.2,"conv":0.2,"ret":0.2,"stab":0.1,"trust":0.1}', '{}', 'draft')`,
      [formulaId, appId],
    );
    const allTen = [...CREATIVE_ATTRIBUTES];
    await creative("rich", { spend: "250" });
    await creative("exactly200", { spend: "200" });
    await creative("poor", { spend: "199.99" });
    await creative("labelled", { spend: "0" });
    await evaluate("labelled", "2026-12-12", "candidate");
    await creative("labelDropped", { spend: "10" });
    await evaluate("labelDropped", "2026-12-10", "candidate");
    await evaluate("labelDropped", "2026-12-12", "learning");
    await creative("complete", { spend: "900", manual: allTen });
    await creative("partial", {
      spend: "400",
      manual: ["format", "cta", "hook_seconds"],
      ai: [["hook_type", "shock", "0.800"]],
    });
    await creative("noThumbnail", { spend: "900", thumbnail: false });
    await pool.query(
      `INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('CREATIVE_ATTRIBUTES', 100)
       ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = 100`,
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM evaluations WHERE app_id = $1", [appId]);
    await pool.query("DELETE FROM agg_creative_daily WHERE app_id = $1", [appId]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM creatives WHERE id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("DELETE FROM formula_versions WHERE id = $1", [formulaId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.query("DELETE FROM ai_runs WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    await pool.query("DELETE FROM ai_budgets WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    await pool.end();
  });

  it("picks Spend at or above the threshold or a latest candidate Label that has a thumbnail and a gap", async () => {
    expect(await mine()).toEqual(["exactly200", "labelled", "partial", "rich"]);
  });

  it("asks only for the attributes that have no effective value with confidence of 0.9 or more", async () => {
    const candidates = await store.pickCandidates({
      minSpendUsd: "200",
      limit: 1000,
      now: NOW,
      promptVersions: PROMPT_VERSIONS,
      maxFailedAttempts: 3,
      retryAfterMs: 1000,
      providerRetryAfterMs: 1000,
    });
    const partial = candidates.find((candidate) => candidate.creativeId === ids.partial);
    expect(partial?.wanted).toEqual(
      CREATIVE_ATTRIBUTES.filter((attribute) => !["format", "cta", "hook_seconds"].includes(attribute)),
    );
    expect(partial?.spendUsd).toBe("400.000000");
    const labelled = candidates.find((candidate) => candidate.creativeId === ids.labelled);
    expect(labelled?.isLabelCandidate).toBe(true);
    expect(labelled?.thumbnailUrl).toBe(`https://cdn.example/${RUN}/labelled.png`);
    expect(labelled).toMatchObject({ displayName: `ai005-${RUN}-labelled`, mediaKind: "image" });
  });

  it("reads only active catalog values for the enum attributes", async () => {
    const catalog = await store.activeCatalog();
    expect(catalog.format).toContain("ugc");
    expect(catalog.hook_seconds).toBeUndefined();
  });

  it("caps thumbnail values at 0.5 with their basis, analyses once and never asks the model again", async () => {
    provider.answer = {
      attributes: [
        { attribute: "format", value: "motion", confidence: 0.95 },
        { attribute: "hook_type", value: "question", confidence: 0.75 },
        { attribute: "concept", value: "tutorial", confidence: 0.5 },
        { attribute: "hook_seconds", value: "1.5", confidence: 0.9 },
      ],
    };
    const outcome = await runAiAttributes(deps());
    expect(outcome.stopped).toBe("completed");
    expect(outcome.analyzed).toBeGreaterThanOrEqual(4);
    const callsAfterFirst = provider.calls.length;

    const rows = await pool.query<{ attribute: string; value: string; confidence: string; basis: string }>(
      `SELECT attribute, value, confidence::text, basis FROM creative_attributes
        WHERE creative_id = $1 AND source = 'ai' ORDER BY attribute`,
      [ids.rich],
    );
    expect(rows.rows).toEqual([
      { attribute: "format", value: "motion", confidence: "0.500", basis: "thumbnail" },
      { attribute: "hook_seconds", value: "1.5", confidence: "0.500", basis: "thumbnail" },
      { attribute: "hook_type", value: "question", confidence: "0.500", basis: "thumbnail" },
    ]);

    const analysis = await pool.query<{
      status: string;
      applied_count: number;
      queued_count: number;
      ai_run_id: string;
    }>("SELECT status, applied_count, queued_count, ai_run_id::text FROM creative_ai_analyses WHERE creative_id = $1", [
      ids.rich,
    ]);
    expect(analysis.rows[0]).toMatchObject({ status: "analyzed", applied_count: 0, queued_count: 3 });
    const run = await pool.query("SELECT purpose FROM ai_runs WHERE id = $1", [analysis.rows[0]?.ai_run_id]);
    expect(run.rows[0]).toEqual({ purpose: "CREATIVE_ATTRIBUTES" });

    // partial was only asked about what it lacked, so its manual attributes were not touched
    const partial = await pool.query<{ source: string }>(
      "SELECT DISTINCT source FROM creative_attributes WHERE creative_id = $1 ORDER BY source",
      [ids.partial],
    );
    expect(partial.rows.map((row) => row.source)).toEqual(["ai", "manual"]);

    expect(await mine()).toEqual([]);
    const again = await runAiAttributes(deps());
    expect(again.considered).toBeLessThan(outcome.considered);
    expect(provider.calls.length).toBe(callsAfterFirst);
  });

  it("stops without an error once the daily budget is spent and marks nothing", async () => {
    await creative("late", { spend: "500" });
    await pool.query("UPDATE ai_budgets SET daily_usd_limit = 0 WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    const before = provider.calls.length;
    const outcome = await runAiAttributes(deps());
    expect(outcome).toMatchObject({ analyzed: 0, failed: 0, stopped: "budget_exhausted" });
    expect(provider.calls.length).toBe(before);
    const marked = await pool.query("SELECT 1 FROM creative_ai_analyses WHERE creative_id = $1", [ids.late]);
    expect(marked.rowCount).toBe(0);
    await pool.query("UPDATE ai_budgets SET daily_usd_limit = 100 WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    const resumed = await runAiAttributes(deps());
    expect(resumed.analyzed).toBeGreaterThanOrEqual(1);
  });

  it("keeps a failed attempt, retries it after the cool-down and stops at the maximum", async () => {
    await creative("flaky", { spend: "600" });
    const failing = (at: string): AiAttributesDeps =>
      deps({ clock: () => new Date(at), fetchThumbnail: () => Promise.reject(new Error("gone")) });
    await runAiAttributes(failing("2026-12-14T03:00:00Z"));
    const row = () =>
      pool.query<{ status: string; attempts: number; failure_reason: string }>(
        "SELECT status, attempts, failure_reason FROM creative_ai_analyses WHERE creative_id = $1",
        [ids.flaky],
      );
    expect((await row()).rows[0]).toEqual({ status: "failed", attempts: 1, failure_reason: "THUMBNAIL_UNAVAILABLE" });
    await runAiAttributes(failing("2026-12-14T04:00:00Z"));
    expect((await row()).rows[0]?.attempts).toBe(1);
    await runAiAttributes(failing("2026-12-14T10:00:00Z"));
    await runAiAttributes(failing("2026-12-14T17:00:00Z"));
    expect((await row()).rows[0]?.attempts).toBe(3);
    await runAiAttributes(failing("2026-12-15T03:00:00Z"));
    expect((await row()).rows[0]?.attempts).toBe(3);
  });

  it("leaves out a Creative whose only thumbnail URL has expired instead of using up its attempts", async () => {
    const signed = (key: string, at: number): string =>
      `https://scontent.example/${RUN}/${key}.jpg?stp=dst&oe=${Math.floor(at / 1000).toString(16)}&_nc_sid=1`;
    await creative("expired", { spend: "610", thumbnail: signed("expired", NOW.getTime() - 1000) });
    await creative("unexpired", { spend: "610", thumbnail: signed("unexpired", NOW.getTime() + 3600_000) });
    const picked = await mine();
    expect(picked).not.toContain("expired");
    expect(picked).toContain("unexpired");
  });

  it("tries a Creative again once its failed thumbnail was replaced, even with its attempts used up", async () => {
    await creative("replaced", { spend: "620" });
    const failing = (at: string): AiAttributesDeps =>
      deps({ clock: () => new Date(at), fetchThumbnail: () => Promise.reject(new Error("gone")) });
    for (const at of ["2026-12-14T03:00:00Z", "2026-12-14T10:00:00Z", "2026-12-14T17:00:00Z"]) {
      await runAiAttributes(failing(at));
    }
    const row = () =>
      pool.query<{ status: string; attempts: number; failed_thumbnail_url: string | null }>(
        "SELECT status, attempts, failed_thumbnail_url FROM creative_ai_analyses WHERE creative_id = $1",
        [ids.replaced],
      );
    const old = `https://cdn.example/${RUN}/replaced.png`;
    expect((await row()).rows[0]).toEqual({ status: "failed", attempts: 3, failed_thumbnail_url: old });
    const later = deps({ clock: () => new Date("2026-12-15T03:00:00Z") });
    await runAiAttributes(later);
    expect((await row()).rows[0]?.status).toBe("failed");
    await pool.query("UPDATE platform_media SET thumbnail_url = $2 WHERE creative_id = $1", [
      ids.replaced,
      `${old}?v=2`,
    ]);
    await runAiAttributes(later);
    expect((await row()).rows[0]).toEqual({ status: "analyzed", attempts: 3, failed_thumbnail_url: null });
  });

  it("refuses to overwrite an analysis that already succeeded and writes none of the new rows", async () => {
    const run = await pool.query<{ ai_run_id: string }>(
      "SELECT ai_run_id::text FROM creative_ai_analyses WHERE creative_id = $1",
      [ids.rich],
    );
    const saved = await store.saveAnalysis({
      creativeId: ids.rich ?? "",
      claimId: randomUUID(),
      aiRunId: run.rows[0]?.ai_run_id ?? "",
      promptVersion: "attrs-v2",
      basis: "thumbnail",
      asked: ["cta"],
      summary: null,
      rows: [{ attribute: "cta", value: "play_now", confidence: "0.990", basis: "thumbnail", evidence: [] }],
      applied: 1,
      queued: 0,
      discarded: 0,
    });
    expect(saved).toBe(false);
    const cta = await pool.query("SELECT 1 FROM creative_attributes WHERE creative_id = $1 AND attribute = 'cta'", [
      ids.rich,
    ]);
    expect(cta.rowCount).toBe(0);
  });

  it("asks again about a Creative analyzed by an older prompt version, once, and keeps the summary", async () => {
    await creative("reasked", { spend: "800" });
    await pool.query(
      `INSERT INTO creative_ai_analyses (creative_id, status, attempts, prompt_version, updated_at)
       VALUES ($1, 'analyzed', 0, 'attrs-v1', $2)`,
      [ids.reasked, NOW],
    );
    expect(await mine()).toContain("reasked");
    provider.answer = {
      attributes: [{ attribute: "format", value: "ugc", confidence: 0.97 }],
      summary_vi: "Nữ chính bị tát giữa tiệc cưới.",
    };
    await runAiAttributes(deps());
    const analysis = await pool.query<{ status: string; prompt_version: string; summary: string }>(
      "SELECT status, prompt_version, summary FROM creative_ai_analyses WHERE creative_id = $1",
      [ids.reasked],
    );
    expect(analysis.rows[0]).toEqual({
      status: "analyzed",
      prompt_version: THUMBNAIL_PROMPT_VERSION,
      summary: "Nữ chính bị tát giữa tiệc cưới.",
    });
    expect(await mine()).not.toContain("reasked");
  });

  it("reads aspect_ratio from a ratio token in the name as a naming row without a convention version", async () => {
    await creative("ratioToken", { spend: "5", name: `DRAMAX-${RUN}_Film_WW_en_211026_9x16 (3)` });
    await creative("ratioPixels", { spend: "5", name: `ai005-${RUN}_1080x1920_hook` });
    await creative("ratioUnknown", { spend: "5", name: `ai005-${RUN}_4x3` });
    await creative("ratioManual", { spend: "5", name: `ai005-${RUN}_16x9`, manual: ["aspect_ratio"] });
    await runAiAttributes(deps());
    const rows = await pool.query<{ creative_id: string; value: string; confidence: string; version: string | null }>(
      `SELECT creative_id::text, value, confidence::text, naming_version_id::text AS version FROM creative_attributes
        WHERE creative_id = ANY($1::uuid[]) AND attribute = 'aspect_ratio' AND source = 'naming'
        ORDER BY value`,
      [[ids.ratioToken, ids.ratioPixels, ids.ratioUnknown, ids.ratioManual]],
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows).toEqual(
      expect.arrayContaining([
        { creative_id: ids.ratioToken, value: "9x16", confidence: "0.950", version: null },
        { creative_id: ids.ratioPixels, value: "9x16", confidence: "0.950", version: null },
      ]),
    );
    const again = await runAiAttributes(deps());
    expect(again.named).toBe(0);
  });

  describe("claims", () => {
    const policy = {
      promptVersion: THUMBNAIL_PROMPT_VERSION,
      withVideoFacts: false,
      thumbnailUrl: null,
      maxFailedAttempts: 3,
      retryAfterMs: 6 * 3600_000,
      providerRetryAfterMs: 30 * 60_000,
    };
    const row = (key: string) =>
      pool.query<{ status: string; attempts: number; failure_reason: string | null }>(
        "SELECT status, attempts, failure_reason FROM creative_ai_analyses WHERE creative_id = $1",
        [ids[key]],
      );

    it("lets only one of many concurrent claims win, and takes over only after the lease expires", async () => {
      await creative("contended", { spend: "700" });
      const creativeId = ids.contended ?? "";
      const claims = await Promise.all(
        Array.from({ length: 8 }, () => store.claim({ ...policy, creativeId, now: NOW, leaseMs: 60_000 })),
      );
      const winners = claims.filter((claim) => claim !== null);
      expect(winners).toHaveLength(1);
      expect(await store.claim({ ...policy, creativeId, now: new Date(NOW.getTime() + 30_000), leaseMs: 60_000 })).toBe(
        null,
      );
      const takeover = await store.claim({
        ...policy,
        creativeId,
        now: new Date(NOW.getTime() + 61_000),
        leaseMs: 60_000,
      });
      expect(takeover).not.toBeNull();
      const late = await store.saveAnalysis({
        creativeId,
        claimId: winners[0] ?? "",
        aiRunId: randomUUID(),
        promptVersion: "attrs-v1",
        basis: "thumbnail",
        asked: ["cta"],
        summary: null,
        rows: [{ attribute: "cta", value: "play_now", confidence: "0.990", basis: "thumbnail", evidence: [] }],
        applied: 1,
        queued: 0,
        discarded: 0,
      });
      expect(late).toBe(false);
      await store.release(takeover ?? "");
      expect((await row("contended")).rowCount).toBe(0);
    });

    it("keeps a provider-wide outage from using up the Creative's attempts", async () => {
      await creative("outage", { spend: "650" });
      const creativeId = ids.outage ?? "";
      let at = NOW.getTime();
      for (let i = 0; i < 5; i += 1) {
        const claim = await store.claim({ ...policy, creativeId, now: new Date(at), leaseMs: 60_000 });
        expect(claim).not.toBeNull();
        await store.recordFailure(claim ?? "", "AI_UNAVAILABLE", new Date(at));
        at += 31 * 60_000;
      }
      expect((await row("outage")).rows[0]).toEqual({
        status: "failed",
        attempts: 0,
        failure_reason: "AI_UNAVAILABLE",
      });
      const tooSoon = await store.claim({ ...policy, creativeId, now: new Date(at - 30 * 60_000), leaseMs: 60_000 });
      expect(tooSoon).toBeNull();
    });

    it("gives a re-claimed Creative its earlier analysis back when the claim is released", async () => {
      await creative("reclaimed", { spend: "630" });
      await pool.query(
        `INSERT INTO creative_ai_analyses (creative_id, status, attempts, prompt_version, summary, updated_at)
         VALUES ($1, 'analyzed', 0, 'attrs-v1', 'Cũ.', $2)`,
        [ids.reclaimed, NOW],
      );
      const claim = await store.claim({ ...policy, creativeId: ids.reclaimed ?? "", now: NOW, leaseMs: 60_000 });
      expect(claim).not.toBeNull();
      await store.release(claim ?? "");
      const after = await pool.query(
        "SELECT status, prompt_version, summary, claim_id FROM creative_ai_analyses WHERE creative_id = $1",
        [ids.reclaimed],
      );
      expect(after.rows[0]).toEqual({ status: "analyzed", prompt_version: "attrs-v1", summary: "Cũ.", claim_id: null });
    });

    it("restores an earlier failure untouched when a claim is released", async () => {
      await creative("released", { spend: "640" });
      const creativeId = ids.released ?? "";
      const first = await store.claim({ ...policy, creativeId, now: NOW, leaseMs: 60_000 });
      await store.recordFailure(first ?? "", "THUMBNAIL_UNAVAILABLE", NOW);
      const later = new Date(NOW.getTime() + 7 * 3600_000);
      const second = await store.claim({ ...policy, creativeId, now: later, leaseMs: 60_000 });
      expect((await row("released")).rows[0]?.status).toBe("in_progress");
      await store.release(second ?? "");
      expect((await row("released")).rows[0]).toEqual({
        status: "failed",
        attempts: 1,
        failure_reason: "THUMBNAIL_UNAVAILABLE",
      });
    });
  });
});

const VF_NOW = new Date("2026-12-19T03:00:00Z");

interface MediaOptions {
  kind?: "video" | "image";
  thumbnail?: boolean;
  facts?: "ready" | "pending";
  linkedAt?: string;
}

suite("PgAiAttributeStore with video facts against Postgres", () => {
  let pool: Pool;
  let store: PgAiAttributeStore;
  let provider: ScriptedProvider;
  let gateway: DefaultLlmGateway;
  let appId: string;
  let accountId: string;
  const ids: Record<string, string> = {};
  const refs: string[] = [];

  async function creative(key: string, spend: string): Promise<string> {
    const id = randomUUID();
    ids[key] = id;
    await pool.query("INSERT INTO creatives (id, display_name) VALUES ($1, $2)", [id, `vf-${RUN}-${key}`]);
    await pool.query(
      `INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
       VALUES ('2026-12-18', $1, 'meta', $2, 'android', $3)`,
      [id, appId, spend],
    );
    return id;
  }

  async function media(key: string, ref: string, options: MediaOptions = {}): Promise<void> {
    const externalRef = `vf-${RUN}-${ref}`;
    refs.push(externalRef);
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, creative_id)
       VALUES ('meta', $1, $2, $3, $4, $5) RETURNING id::text`,
      [
        accountId,
        externalRef,
        options.kind ?? "video",
        options.thumbnail === false ? null : `https://cdn.example/${externalRef}.jpg`,
        ids[key],
      ],
    );
    await pool.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence, created_at)
       VALUES ($1, $2, 'enrichment', 1, $3)`,
      [ids[key], inserted.rows[0]?.id, options.linkedAt ?? "2026-12-01T00:00:00Z"],
    );
    if (options.facts !== undefined) await facts(ref, options.facts);
  }

  async function facts(ref: string, status: "ready" | "pending", body: unknown = VIDEO_FACTS): Promise<void> {
    const ready = status === "ready";
    await pool.query(
      `INSERT INTO creative_video_facts (platform_code, external_ref, asset_id, status, facts_version, model, facts,
         analyzed_at, source_updated_at)
       VALUES ('meta', $1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (platform_code, external_ref) DO UPDATE
         SET status = EXCLUDED.status, facts_version = EXCLUDED.facts_version, model = EXCLUDED.model,
             facts = EXCLUDED.facts, analyzed_at = EXCLUDED.analyzed_at`,
      [
        `vf-${RUN}-${ref}`,
        randomUUID(),
        status,
        ready ? 1 : null,
        ready ? "gemini/gemini-2.5-flash" : null,
        ready ? JSON.stringify(body) : null,
        ready ? VF_NOW : null,
        VF_NOW,
      ],
    );
  }

  function deps(overrides: Partial<AiAttributesDeps> = {}): AiAttributesDeps {
    return {
      store,
      gateway,
      fetchThumbnail: okThumbnail,
      clock: () => VF_NOW,
      config: { batchSize: 1000 },
      ...overrides,
    };
  }

  async function pick(key: string) {
    const candidates = await store.pickCandidates({
      minSpendUsd: "200",
      limit: 1000,
      now: VF_NOW,
      promptVersions: PROMPT_VERSIONS,
      maxFailedAttempts: 3,
      retryAfterMs: 6 * 3600_000,
      providerRetryAfterMs: 30 * 60_000,
    });
    return candidates.find((candidate) => candidate.creativeId === ids[key]);
  }

  async function aiRows(key: string) {
    const rows = await pool.query<{
      attribute: string;
      value: string;
      confidence: string;
      basis: string;
      evidence: unknown;
    }>(
      `SELECT attribute, value, confidence::text, basis, evidence FROM creative_attributes
        WHERE creative_id = $1 AND source = 'ai' ORDER BY attribute`,
      [ids[key]],
    );
    return rows.rows;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    store = new PgAiAttributeStore(pool);
    provider = new ScriptedProvider();
    const sql = new SqlLlmStore(pool);
    gateway = new DefaultLlmGateway({ config: FAKE_CONFIG, adapters: [provider], runs: sql, budgets: sql });
    appId = randomUUID();
    await pool.query(
      "INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1, $2, 'android', 'vf', 'iaa')",
      [appId, `com.vf.${RUN}`],
    );
    accountId = randomUUID();
    await pool.query(
      `INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone)
       VALUES ($1, 'meta', $2, 'vf', 'USD', 'Asia/Ho_Chi_Minh')`,
      [accountId, `vf-${RUN}`],
    );
    await pool.query(
      `INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('CREATIVE_ATTRIBUTES', 100)
       ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = 100`,
    );
  });

  afterAll(async () => {
    const creativeIds = Object.values(ids);
    await pool.query("DELETE FROM creative_enrichment_staging WHERE creative_id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("DELETE FROM creative_video_facts WHERE external_ref = ANY($1::text[])", [refs]);
    await pool.query("DELETE FROM agg_creative_daily WHERE app_id = $1", [appId]);
    await pool.query("DELETE FROM creatives WHERE id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.query("DELETE FROM ai_runs WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    await pool.query("DELETE FROM ai_budgets WHERE purpose = 'CREATIVE_ATTRIBUTES'");
    await pool.end();
  });

  it("reads the ready facts of the first linked media and the Ads Management analysis as context", async () => {
    await creative("multi", "900");
    await media("multi", "pending-first", { facts: "pending", linkedAt: "2026-12-01T00:00:00Z" });
    await media("multi", "ready-second", { facts: "ready", linkedAt: "2026-12-02T00:00:00Z" });
    await media("multi", "ready-third", { facts: "ready", linkedAt: "2026-12-03T00:00:00Z" });
    await pool.query(
      `INSERT INTO creative_enrichment_staging (asset_id, sha256, original_name, mime_type, source_updated_at, naming,
         media, analysis, creative_id)
       VALUES ($1, $2, 'slap.mp4', 'video/mp4', $3, '{}', '{}', $4::jsonb, $5)`,
      [
        randomUUID(),
        "a".repeat(64),
        VF_NOW,
        JSON.stringify({ summary: "A slap in an office", detected_hooks: ["slap", 3], visual_style: [] }),
        ids.multi,
      ],
    );
    const picked = await pick("multi");
    expect(picked?.videoFacts).toMatchObject({ platformCode: "meta", externalRef: `vf-${RUN}-ready-second` });
    expect(picked?.videoFacts?.facts).toEqual(VIDEO_FACTS);
    expect(picked?.enrichment).toEqual({ summary: "A slap in an office", detectedHooks: ["slap"], visualStyle: [] });
  });

  it("picks a Creative with ready facts and no thumbnail, but not one with neither", async () => {
    await creative("factsOnly", "800");
    await media("factsOnly", "facts-only", { thumbnail: false, facts: "ready" });
    await creative("nothing", "800");
    await media("nothing", "nothing", { thumbnail: false, facts: "pending" });
    expect((await pick("factsOnly"))?.thumbnailUrl).toBeNull();
    expect(await pick("nothing")).toBeUndefined();
  });

  it("stores basis and evidence, and replaces a thumbnail guess the video analysis did not confirm", async () => {
    await creative("video", "700");
    await media("video", "video", { facts: "ready" });
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, basis)
       VALUES ($1, 'concept', 'ai', 'tutorial', 0.5, 'thumbnail'), ($1, 'cta', 'manual', 'install_now', 1, NULL)`,
      [ids.video],
    );
    provider.answer = {
      attributes: [
        {
          attribute: "hook_type",
          value: "shock",
          confidence: 0.93,
          evidence: [{ at_ms: 400, quote: "Sudden slap between two men" }],
        },
        { attribute: "concept", value: "revenge", confidence: 0.4, evidence: [{ at_ms: 0, quote: "slaps" }] },
      ],
    };
    await runAiAttributes(deps());
    const rows = await aiRows("video");
    expect(rows.map((row) => row.attribute)).toEqual(["hook_seconds", "hook_type", "pace_bucket"]);
    expect(rows.find((row) => row.attribute === "hook_type")).toEqual({
      attribute: "hook_type",
      value: "shock",
      confidence: "0.930",
      basis: "video_facts",
      evidence: [{ at_ms: 400, quote: "Sudden slap between two men" }],
    });
    expect(rows.find((row) => row.attribute === "pace_bucket")).toMatchObject({
      value: "fast",
      confidence: "1.000",
      evidence: [{ at_ms: null, quote: "14 cuts, 4.66 cuts per 10 s" }],
    });
    const manual = await pool.query("SELECT 1 FROM creative_attributes WHERE creative_id = $1 AND source = 'manual'", [
      ids.video,
    ]);
    expect(manual.rowCount).toBe(1);
    const analysis = await pool.query<{ prompt_version: string }>(
      "SELECT prompt_version FROM creative_ai_analyses WHERE creative_id = $1",
      [ids.video],
    );
    expect(analysis.rows[0]?.prompt_version).toBe(VIDEO_FACTS_PROMPT_VERSION);
    expect(provider.calls.at(-1)?.input.user).toContain("Video facts:");
  });

  it("analyzes a thumbnail-analyzed Creative again once its facts are ready, then never again", async () => {
    await creative("later", "650");
    await media("later", "later", { facts: "pending" });
    provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
    await runAiAttributes(deps());
    expect((await aiRows("later")).find((row) => row.attribute === "format")).toMatchObject({
      confidence: "0.500",
      basis: "thumbnail",
    });
    const version = () =>
      pool.query<{ prompt_version: string }>("SELECT prompt_version FROM creative_ai_analyses WHERE creative_id = $1", [
        ids.later,
      ]);
    expect((await version()).rows[0]?.prompt_version).toBe(THUMBNAIL_PROMPT_VERSION);
    expect(await pick("later")).toBeUndefined();

    await facts("later", "ready");
    expect((await pick("later"))?.videoFacts).not.toBeNull();
    provider.answer = {
      attributes: [{ attribute: "format", value: "ugc", confidence: 0.6, evidence: [{ at_ms: 0, quote: "office" }] }],
    };
    const calls = provider.calls.length;
    await runAiAttributes(deps());
    expect(provider.calls.length).toBe(calls + 1);
    expect((await version()).rows[0]?.prompt_version).toBe(VIDEO_FACTS_PROMPT_VERSION);
    const rows = await aiRows("later");
    expect(rows.every((row) => row.basis === "video_facts")).toBe(true);
    expect(rows.map((row) => row.attribute)).not.toContain("format");
    expect(await pick("later")).toBeUndefined();
  });
});
