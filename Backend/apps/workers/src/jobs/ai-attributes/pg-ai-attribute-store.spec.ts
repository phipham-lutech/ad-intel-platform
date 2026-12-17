import { randomUUID } from "node:crypto";

import { DefaultLlmGateway, SqlLlmStore } from "@adintel/llm-gateway";
import { CREATIVE_ATTRIBUTES } from "@adintel/shared";
import { Pool } from "pg";

import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { PgAiAttributeStore } from "./pg-ai-attribute-store";
import { CREATIVE_ATTRIBUTES_PROMPT_VERSION } from "./prompt";
import { FAKE_CONFIG, ScriptedProvider, okThumbnail } from "./testing/fakes";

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
      thumbnail?: boolean;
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
        [platform, accountId, `ai005-${RUN}-${key}`, `https://cdn.example/${RUN}/${key}.png`, id],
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
      promptVersion: CREATIVE_ATTRIBUTES_PROMPT_VERSION,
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
      promptVersion: CREATIVE_ATTRIBUTES_PROMPT_VERSION,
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

  it("applies, queues and drops by confidence, analyses once and never calls the model for it again", async () => {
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

    const rows = await pool.query<{ attribute: string; value: string; source: string; confidence: string }>(
      `SELECT attribute, value, source, confidence::text FROM creative_attributes
        WHERE creative_id = $1 AND source = 'ai' ORDER BY attribute`,
      [ids.rich],
    );
    expect(rows.rows).toEqual([
      { attribute: "format", value: "motion", source: "ai", confidence: "0.950" },
      { attribute: "hook_seconds", value: "1.5", source: "ai", confidence: "0.900" },
      { attribute: "hook_type", value: "question", source: "ai", confidence: "0.750" },
    ]);

    const analysis = await pool.query<{
      status: string;
      applied_count: number;
      queued_count: number;
      ai_run_id: string;
    }>("SELECT status, applied_count, queued_count, ai_run_id::text FROM creative_ai_analyses WHERE creative_id = $1", [
      ids.rich,
    ]);
    expect(analysis.rows[0]).toMatchObject({ status: "analyzed", applied_count: 2, queued_count: 1 });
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
      summary: null,
      rows: [{ attribute: "cta", value: "play_now", confidence: "0.990" }],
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
      prompt_version: CREATIVE_ATTRIBUTES_PROMPT_VERSION,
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
    expect(rows.rows).toEqual([
      { creative_id: ids.ratioToken, value: "9x16", confidence: "0.950", version: null },
      { creative_id: ids.ratioPixels, value: "9x16", confidence: "0.950", version: null },
    ]);
    const again = await runAiAttributes(deps());
    expect(again.named).toBe(0);
  });

  describe("claims", () => {
    const policy = {
      promptVersion: CREATIVE_ATTRIBUTES_PROMPT_VERSION,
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
        summary: null,
        rows: [{ attribute: "cta", value: "play_now", confidence: "0.990" }],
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
