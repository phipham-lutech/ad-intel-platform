import { randomUUID } from "node:crypto";

import { DefaultLlmGateway, SqlLlmStore } from "@adintel/llm-gateway";
import { Pool } from "pg";

import { runAiInsights } from "./ai-insights-job";
import { liftRowId } from "./lift-math";
import { AUTO_RETIRE_ACTOR, PgInsightStore } from "./pg-insight-store";
import { draft, liftRow, noisyLiftRow, ScriptedAdapter, TEST_LLM_CONFIG } from "./testing/fixtures";

import type { LiftRow, NewInsight } from "./types";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) {
  console.warn("TEST_DATABASE_URL not set: PgInsightStore integration tests are skipped");
}

// Far from any real data, so max(computed_on) in this suite is decided by these rows.
const DAY = "2099-01-10";
const LATER = "2099-01-11";

suite("PgInsightStore against Postgres", () => {
  let pool: Pool;
  let store: PgInsightStore;
  const appId = randomUUID();
  const runId = randomUUID();
  const tag = `it_ai_insights_${randomUUID().slice(0, 8)}`;
  let operatorId = "";
  let previousBudget: string | null = null;

  async function insertLift(row: LiftRow): Promise<void> {
    await pool.query(
      `INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value, with_n,
         without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        row.computedOn,
        row.basis,
        row.appId,
        row.os,
        row.platformCode,
        row.cohortAge,
        row.attribute,
        row.value,
        row.withN,
        row.withoutN,
        row.winRateWith,
        row.winRateWithout,
        row.lift,
        row.ciLow,
        row.ciHigh,
      ],
    );
  }

  function newInsight(row: LiftRow): NewInsight {
    return {
      scope: { app_id: row.appId, os: row.os, platform: row.platformCode },
      statementCode: "ATTRIBUTE_VALUE_OUTPERFORMS",
      params: { attribute: row.attribute, value: row.value, basis: row.basis, direction: "outperforms" },
      evidence: {
        lift_ids: [liftRowId(row)],
        lift: [
          {
            id: liftRowId(row),
            computed_on: row.computedOn,
            basis: row.basis,
            app_id: row.appId,
            os: row.os,
            platform_code: row.platformCode,
            cohort_age: row.cohortAge,
            attribute: row.attribute,
            value: row.value,
            with_n: row.withN,
            without_n: row.withoutN,
            win_rate_with: row.winRateWith,
            win_rate_without: row.winRateWithout,
            lift: row.lift,
            ci_low: row.ciLow,
            ci_high: row.ciHigh,
          },
        ],
      },
      aiTextVi: "Creative có Hook dạng question có Lift 1,42.",
      createdByRun: runId,
    };
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url ?? "" });
    store = new PgInsightStore(pool);
    await pool.query("INSERT INTO apps (id, bundle_id, os, name, monetization) VALUES ($1, $2, 'android', $3, 'iaa')", [
      appId,
      `com.example.insight${randomUUID().slice(0, 8)}`,
      "Insight store test",
    ]);
    await pool.query(
      `INSERT INTO ai_runs (id, purpose, provider, model, prompt_version)
       VALUES ($1, 'INSIGHT_DRAFT', 'gemini', 'gemini-2.5-flash', $2)`,
      [runId, tag],
    );
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name) VALUES ($1, 'Insight test') RETURNING id",
      [tag],
    );
    const user = await pool.query<{ id: string }>(
      "INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, 'Operator', 'x', $2) RETURNING id",
      [`${tag}@lutech.vn`, role.rows[0]?.id],
    );
    operatorId = user.rows[0]?.id ?? "";
    previousBudget = (await new SqlLlmStore(pool).dailyLimitUsd("INSIGHT_DRAFT")) ?? null;
    await pool.query(
      `INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('INSIGHT_DRAFT', 1000)
       ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = 1000`,
    );
  });

  afterEach(async () => {
    await pool.query("DELETE FROM insights WHERE scope->>'app_id' = $1", [appId]);
    await pool.query("DELETE FROM lift_results WHERE app_id = $1", [appId]);
  });

  afterAll(async () => {
    await pool.query(
      "DELETE FROM insights WHERE created_by_run IN (SELECT id FROM ai_runs WHERE prompt_version = $1)",
      [tag],
    );
    await pool.query("DELETE FROM ai_runs WHERE prompt_version = $1", [tag]);
    if (previousBudget === null) await pool.query("DELETE FROM ai_budgets WHERE purpose = 'INSIGHT_DRAFT'");
    else
      await pool.query("UPDATE ai_budgets SET daily_usd_limit = $1 WHERE purpose = 'INSIGHT_DRAFT'", [previousBudget]);
    await pool.query("DELETE FROM users WHERE id = $1", [operatorId]);
    await pool.query("DELETE FROM roles WHERE code = $1", [tag]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.end();
  });

  const row = (overrides: Partial<LiftRow> = {}): LiftRow => liftRow({ appId, computedOn: DAY, ...overrides });

  it("reads the day's Lift with decimals as text and dates as YYYY-MM-DD", async () => {
    await insertLift(row());
    await insertLift(noisyLiftRow({ appId, computedOn: DAY, value: "noise" }));
    await insertLift(row({ computedOn: LATER, value: "later" }));
    expect(await store.latestComputedOn()).toBe(LATER);
    const notable = await store.notableLift(DAY);
    const ours = notable.filter((found) => found.appId === appId);
    expect(ours).toEqual([row({ winRateWith: "0.32350", lift: "1.420700", ciLow: "1.051200", ciHigh: "1.920400" })]);
  });

  it("leaves out rows with an undefined Lift or an interval around 1", async () => {
    await insertLift(row({ lift: null, ciLow: "1.500000", ciHigh: null, value: "undefined_lift" }));
    await insertLift(noisyLiftRow({ appId, computedOn: DAY }));
    expect((await store.notableLift(DAY)).filter((found) => found.appId === appId)).toEqual([]);
  });

  it("finds the rows for given keys on a day", async () => {
    await insertLift(row());
    await insertLift(row({ cohortAge: "d14" }));
    const found = await store.liftRows(DAY, [row()]);
    expect(found.map((item) => item.cohortAge)).toEqual(["d7"]);
    expect(await store.liftRows(LATER, [row()])).toEqual([]);
    expect(await store.liftRows(DAY, [])).toEqual([]);
  });

  it("inserts a proposed Insight once and reports an equivalent one as covered", async () => {
    expect(await store.insertProposed(newInsight(row()))).toBe(true);
    expect(await store.insertProposed(newInsight(row({ cohortAge: "d14" })))).toBe(false);
    const stored = await pool.query<{ evidence: { lift_ids: string[] } }>(
      "SELECT status, statement_code, ai_text_vi, reviewed_by, evidence FROM insights WHERE scope->>'app_id' = $1",
      [appId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({
      status: "proposed",
      statement_code: "ATTRIBUTE_VALUE_OUTPERFORMS",
      reviewed_by: null,
    });
    expect(stored.rows[0]?.evidence.lift_ids).toEqual([liftRowId(row())]);
    const covered = await store.coveredKeys();
    expect([...covered].some((key) => key.startsWith(`${appId}|android|meta|mmp|hook_type|question`))).toBe(true);
  });

  it("serialises two runs that propose the same Insight at once", async () => {
    const outcomes = await Promise.all([
      store.insertProposed(newInsight(row())),
      store.insertProposed(newInsight(row())),
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
  });

  it("lists active Insights with the keys of the Lift rows they cite", async () => {
    await store.insertProposed(newInsight(row()));
    const active = (await store.activeInsights()).filter((insight) =>
      insight.evidenceKeys.some((key) => key.appId === appId),
    );
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ status: "proposed", direction: "outperforms" });
    expect(active[0]?.evidenceKeys[0]).toEqual({
      basis: "mmp",
      appId,
      os: "android",
      platformCode: "meta",
      cohortAge: "d7",
      attribute: "hook_type",
      value: "question",
    });
  });

  it("retires an Insight with an audit row written by the system, and not twice", async () => {
    await store.insertProposed(newInsight(row()));
    const inserted = await pool.query<{ id: string }>("SELECT id FROM insights WHERE scope->>'app_id' = $1", [appId]);
    const id = inserted.rows[0]?.id ?? "";
    expect(await store.autoRetire(id, "the interval contains 1")).toBe(true);
    expect(await store.autoRetire(id, "again")).toBe(false);
    const after = await pool.query<{ status: string; evidence: { auto_retired_reason: string } }>(
      "SELECT status, evidence FROM insights WHERE id = $1",
      [id],
    );
    expect(after.rows[0]?.status).toBe("retired");
    expect(after.rows[0]?.evidence.auto_retired_reason).toBe("the interval contains 1");
    const audit = await pool.query(
      "SELECT actor_user_id, actor_label, action, entity_type, before, after FROM audit_log WHERE entity_id = $1",
      [id],
    );
    expect(audit.rows).toEqual([
      {
        actor_user_id: null,
        actor_label: AUTO_RETIRE_ACTOR,
        action: "SYSTEM retire insight",
        entity_type: "insights",
        before: { status: "proposed" },
        after: { status: "retired", reason: "the interval contains 1" },
      },
    ]);
  });

  it("proposes again after the system retired an Insight, but not after an operator did", async () => {
    await store.insertProposed(newInsight(row()));
    const { rows } = await pool.query<{ id: string }>("SELECT id FROM insights WHERE scope->>'app_id' = $1", [appId]);
    const id = rows[0]?.id ?? "";
    await store.autoRetire(id, "interval");
    expect(await store.insertProposed(newInsight(row()))).toBe(true);

    await pool.query("DELETE FROM insights WHERE scope->>'app_id' = $1", [appId]);
    await store.insertProposed(newInsight(row()));
    await pool.query(
      "UPDATE insights SET status = 'retired', reviewed_by = $1, reviewed_at = now() WHERE scope->>'app_id' = $2",
      [operatorId, appId],
    );
    expect(await store.insertProposed(newInsight(row()))).toBe(false);
  });

  it("runs the whole job: proposes from a day's Lift, retires when the next day's interval contains 1", async () => {
    await insertLift(row());
    const sql = new SqlLlmStore(pool);
    const adapter = new ScriptedAdapter([{ insights: [draft({ evidence_ids: ["E1"] })] }]);
    const config = {
      ...TEST_LLM_CONFIG,
      purposes: {
        ...TEST_LLM_CONFIG.purposes,
        INSIGHT_DRAFT: { ...TEST_LLM_CONFIG.purposes.INSIGHT_DRAFT, promptVersion: tag },
      },
    };
    const gateway = new DefaultLlmGateway({ config, adapters: [adapter], runs: sql, budgets: sql });
    const deps = { store, gateway, runLog: gateway };
    const first = await runAiInsights(deps, { computedOn: DAY });
    expect(first).toMatchObject({ candidates: 1, proposed: 1, retired: 0 });
    await insertLift(noisyLiftRow({ appId, computedOn: LATER }));
    const second = await runAiInsights(deps, { computedOn: LATER });
    expect(second).toMatchObject({ retired: 1, proposed: 0 });
    const stored = await pool.query("SELECT status FROM insights WHERE scope->>'app_id' = $1", [appId]);
    expect(stored.rows).toEqual([{ status: "retired" }]);
    const run = await pool.query(
      `SELECT i.created_by_run, r.verifier_result, r.purpose
       FROM insights i JOIN ai_runs r ON r.id = i.created_by_run
       WHERE i.scope->>'app_id' = $1`,
      [appId],
    );
    expect(run.rows).toEqual([expect.objectContaining({ verifier_result: "passed", purpose: "INSIGHT_DRAFT" })]);
  });
});
