import { randomUUID } from "node:crypto";

import { DefaultLlmGateway, explainEvaluation, SqlLlmStore } from "@adintel/llm-gateway";
import { Pool } from "pg";

import { PgRecommendationRepository } from "./pg-recommendation-repository";
import { exampleOutput, examplePack, ScriptedAdapter, TEST_LLM_CONFIG } from "./testing/recommendations-test-app";
import { createAdminUser } from "../../iam/auth/cli/admin-provisioner";
import { FAST_SCRYPT } from "../../iam/auth/testing/test-app";
import { AppScope } from "../../iam/rbac/app-scope";

import type { NewRecommendation } from "./recommendations.types";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgRecommendationRepository integration tests are skipped");

const TAG = `ai003-${randomUUID().slice(0, 8)}`;
const ACTOR_EMAIL = "ai003-decider@lutech.vn";
const OTHER_APP = randomUUID();

const CONTENT: Omit<NewRecommendation, "evaluationId" | "aiRunId"> = {
  verdict: "hold",
  claims: [{ text_vi: "ROAS D7 đạt 0,42.", evidence_ids: ["E2"] }],
  counterEvidence: [{ text_vi: "Gate G3 chưa đạt.", evidence_ids: ["E7"] }],
  actions: [{ action: "keep_budget", text_vi: "Giữ ngân sách.", evidence_ids: ["E7", "E2"] }],
};

suite("PgRecommendationRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgRecommendationRepository;
  let appId: string;
  let evaluationId: string;
  let actorId: string;
  const runIds: string[] = [];

  async function newRun(verifierResult: "passed" | "rejected"): Promise<string> {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO ai_runs (purpose, provider, model, prompt_version, verifier_result)
       VALUES ('EVALUATION_EXPLAIN', 'gemini', 'gemini-2.5-flash', $1, $2) RETURNING id::text AS id`,
      [TAG, verifierResult],
    );
    const id = inserted.rows[0]?.id ?? "";
    runIds.push(id);
    return id;
  }

  function content(aiRunId: string): NewRecommendation {
    return { evaluationId, aiRunId, ...CONTENT };
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    repo = new PgRecommendationRepository(pool);
    const created = await createAdminUser(
      pool,
      { email: ACTOR_EMAIL, displayName: "AI-003 Decider", password: "a long enough password" },
      FAST_SCRYPT,
    );
    const existing = await pool.query<{ id: string }>("SELECT id::text AS id FROM users WHERE email = $1", [
      ACTOR_EMAIL,
    ]);
    actorId = created.status === "created" ? created.userId : (existing.rows[0]?.id ?? "");
    const app = await pool.query<{ id: string }>(
      `INSERT INTO apps (bundle_id, os, name, monetization)
       VALUES ($1, 'android', 'AI-003 test', 'iap')
       RETURNING id::text AS id`,
      [`com.example.${TAG}`],
    );
    appId = app.rows[0]?.id ?? "";
    const formula = await pool.query<{ id: string }>(
      `INSERT INTO formula_versions (app_id, os, weights, thresholds)
       VALUES ($1, 'android', '{"rev":0.35,"acq":0.2,"conv":0.15,"ret":0.1,"stab":0.1,"trust":0.1}', '{}')
       RETURNING id::text AS id`,
      [appId],
    );
    const evaluation = await pool.query<{ id: string }>(
      `INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, formula_version_id,
         peer_group_key, peer_size, label, inputs_hash)
       VALUES ('2026-12-12', 'campaign', $1, $2, 'android', 'meta', 'd7', $3, 'k', 3, 'learning', 'h')
       RETURNING id::text AS id`,
      [randomUUID(), appId, formula.rows[0]?.id],
    );
    evaluationId = evaluation.rows[0]?.id ?? "";
  });

  afterAll(async () => {
    await pool.query("DELETE FROM recommendations WHERE evaluation_id = $1", [evaluationId]);
    await pool.query("DELETE FROM ai_runs WHERE id = ANY($1::uuid[])", [runIds]);
    await pool.query("DELETE FROM evaluations WHERE id = $1", [evaluationId]);
    await pool.query("DELETE FROM formula_versions WHERE app_id = $1", [appId]);
    await pool.query("DELETE FROM apps WHERE id = $1", [appId]);
    await pool.end();
  });

  it("finds an Evaluation only for a scope that covers its App", async () => {
    expect(await repo.findEvaluation(evaluationId, AppScope.all())).toEqual({
      id: evaluationId,
      level: "campaign",
      appId,
      label: "learning",
    });
    expect(await repo.findEvaluation(evaluationId, AppScope.only([appId]))).not.toBeNull();
    expect(await repo.findEvaluation(evaluationId, AppScope.only([OTHER_APP]))).toBeNull();
    expect(await repo.findEvaluation(evaluationId, AppScope.only([]))).toBeNull();
  });

  it("stores the answer as json and reads back the verifier result of its run", async () => {
    const passed = await repo.insert(content(await newRun("passed")));
    expect(passed).toMatchObject({
      evaluationId,
      verdict: "hold",
      status: "shown",
      decidedBy: null,
      verifierResult: "passed",
      level: "campaign",
      appId,
      claims: CONTENT.claims,
      counterEvidence: CONTENT.counterEvidence,
      actions: CONTENT.actions,
    });
    const refused = await repo.insert({
      ...content(await newRun("rejected")),
      verdict: "insufficient_evidence",
      claims: [],
      counterEvidence: [],
      actions: [],
    });
    expect(refused.verifierResult).toBe("rejected");
    expect(refused.claims).toEqual([]);
  });

  it("hides a Recommendation from a scope that does not cover its App", async () => {
    const stored = await repo.insert(content(await newRun("passed")));
    expect((await repo.findById(stored.id, AppScope.only([appId])))?.id).toBe(stored.id);
    expect(await repo.findById(stored.id, AppScope.only([OTHER_APP]))).toBeNull();
  });

  it("decides a shown Recommendation once", async () => {
    const stored = await repo.insert(content(await newRun("passed")));
    const accepted = await repo.decide(stored.id, "accepted", actorId);
    expect(accepted).toMatchObject({ status: "accepted", decidedBy: actorId });
    expect(await repo.decide(stored.id, "rejected", actorId)).toBeNull();
    expect((await repo.findById(stored.id, AppScope.all()))?.status).toBe("accepted");
  });

  describe("through the gateway and the ai_runs table", () => {
    const hallucinated = {
      ...(exampleOutput() as object),
      claims: [{ text_vi: "ROAS D7 đạt 0,87.", evidence_ids: ["E2"] }],
    };

    async function explain(replies: unknown[]) {
      const store = new SqlLlmStore(pool);
      await pool.query(
        `INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('EVALUATION_EXPLAIN', 1000)
         ON CONFLICT (purpose) DO UPDATE SET daily_usd_limit = GREATEST(ai_budgets.daily_usd_limit, 1000)`,
      );
      const adapter = new ScriptedAdapter(replies);
      const gateway = new DefaultLlmGateway({
        config: TEST_LLM_CONFIG,
        adapters: [adapter],
        runs: store,
        budgets: store,
      });
      const result = await explainEvaluation({ gateway, runLog: gateway, pack: examplePack(), label: "candidate" });
      runIds.push(...result.usages.map((usage) => usage.runId));
      return result;
    }

    it("marks the run of a passing answer passed and links the Recommendation to it", async () => {
      const result = await explain([exampleOutput()]);
      expect(result.status).toBe("passed");
      const stored = await repo.insert(content(result.usage.runId));
      expect(stored.verifierResult).toBe("passed");
      const runs = await pool.query("SELECT verifier_result FROM ai_runs WHERE id = $1", [result.usage.runId]);
      expect(runs.rows).toEqual([{ verifier_result: "passed" }]);
    });

    it("marks both runs rejected when the retry fails too", async () => {
      const result = await explain([hallucinated, hallucinated]);
      expect(result.status).toBe("rejected");
      const runs = await pool.query<{ verifier_result: string }>(
        "SELECT verifier_result FROM ai_runs WHERE id = ANY($1::uuid[]) ORDER BY created_at",
        [result.usages.map((usage) => usage.runId)],
      );
      expect(runs.rows.map((row) => row.verifier_result)).toEqual(["rejected", "rejected"]);
      const stored = await repo.insert({ ...content(result.usage.runId), verdict: "insufficient_evidence" });
      expect(stored.verifierResult).toBe("rejected");
    });
  });
});
