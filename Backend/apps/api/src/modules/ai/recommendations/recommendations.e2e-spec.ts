import { LlmProviderError } from "@adintel/llm-gateway";

import { EvidencePackUnavailableError } from "./evidence-pack.source";
import {
  APP_BJ,
  APP_SM,
  CAMPAIGN_EVALUATION_ID,
  CREATIVE_EVALUATION_ID,
  createRecommendationsTestApp,
  exampleOutput,
  examplePack,
} from "./testing/recommendations-test-app";

import type { RecommendationsTestApp } from "./testing/recommendations-test-app";

const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999";
const LABELS = ["learning", "candidate", "winner", "underperform", "fatigued"] as const;

const HALLUCINATED = {
  ...(exampleOutput() as object),
  claims: [{ text_vi: "ROAS D7 đạt 0,87, cao hơn 78,5% Peer Group.", evidence_ids: ["E2"] }],
};

const SCALE = {
  verdict: "scale",
  claims: [{ text_vi: "ROAS D7 đạt 0,42, cao hơn 78,5% Peer Group.", evidence_ids: ["E2"] }],
  counter_evidence: [{ text_vi: "Gia tốc ROAS D7 âm 0,012.", evidence_ids: ["E3"] }],
  actions: [{ action: "keep_budget", text_vi: "Giữ ngân sách.", evidence_ids: ["E2"] }],
};

interface Body {
  id: string;
  verdict: string;
  verifier_result: string;
  status: string;
  decided_by: string | null;
  claims: { text_vi: string; evidence_ids: string[] }[];
  counter_evidence: unknown[];
  actions: unknown[];
}

describe("POST /recommendations and PATCH /recommendations/:id", () => {
  let t: RecommendationsTestApp;
  let operator: Record<string, string>;

  async function setup(replies: unknown[], options: { budget?: string | null } = {}): Promise<void> {
    t = await createRecommendationsTestApp({
      replies,
      ...(options.budget === undefined ? {} : { dailyBudgetUsd: options.budget }),
    });
    t.addEvaluation({ id: CAMPAIGN_EVALUATION_ID });
    operator = await t.addUser("operator", { roleCode: "operator", allApps: true });
  }

  afterEach(async () => {
    await t.app.close();
  });

  function post(evaluationId: string, headers = operator) {
    return t.request("POST", "/recommendations", { headers, payload: { evaluation_id: evaluationId } });
  }

  describe("a verified Recommendation", () => {
    it("is stored and returned with its claims, counter evidence and actions", async () => {
      await setup([exampleOutput()]);
      const response = await post(CAMPAIGN_EVALUATION_ID);
      const body = response.body as Body;
      expect(response.status).toBe(201);
      expect(body).toMatchObject({
        verdict: "hold",
        verifier_result: "passed",
        status: "shown",
        decided_by: null,
        actions: [{ action: "keep_budget", evidence_ids: ["E7", "E2"] }],
      });
      expect(body.claims[0]?.text_vi).toContain("0.4210");
      expect(t.store.recommendations.size).toBe(1);
      expect(t.ledger.runs.map((run) => run.verifierResult)).toEqual(["passed"]);
      expect(t.ledger.runs[0]?.evidencePackHash).toBe(examplePack().evidence_pack_hash);
    });

    it("records who asked, under the permission of the Evaluation level", async () => {
      await setup([exampleOutput()]);
      await post(CAMPAIGN_EVALUATION_ID);
      expect(t.audit.entries).toHaveLength(1);
      expect(t.audit.entries[0]).toMatchObject({
        actorUserId: "operator",
        action: "POST /api/v1/recommendations",
        entityType: "campaigns",
        permission: "campaigns.request_recommendation",
      });
    });

    it("is corrected by the one retry when the first answer is wrong", async () => {
      await setup([HALLUCINATED, exampleOutput()]);
      const response = await post(CAMPAIGN_EVALUATION_ID);
      expect((response.body as Body).verifier_result).toBe("passed");
      expect(t.adapter.calls).toHaveLength(2);
      expect(t.ledger.runs.map((run) => run.verifierResult)).toEqual(["rejected", "passed"]);
    });
  });

  describe("an answer the verifier refuses", () => {
    it("is rejected after one retry when it states a number that is not in the pack", async () => {
      await setup([HALLUCINATED, HALLUCINATED, exampleOutput()]);
      const response = await post(CAMPAIGN_EVALUATION_ID);
      const body = response.body as Body;
      expect(response.status).toBe(201);
      expect(body).toMatchObject({
        verdict: "insufficient_evidence",
        verifier_result: "rejected",
        claims: [],
        counter_evidence: [],
        actions: [],
        status: "shown",
      });
      expect(t.adapter.calls).toHaveLength(2);
      expect(t.adapter.calls[1]?.input.user).toContain("0,87");
      expect(t.ledger.runs.map((run) => run.verifierResult)).toEqual(["rejected", "rejected"]);
      expect(JSON.stringify(body)).not.toContain("0,87");
    });

    it("is rejected when the verdict is scale and the Label is learning", async () => {
      await setup([SCALE, SCALE]);
      t.addEvaluation({ id: CREATIVE_EVALUATION_ID, level: "creative", label: "learning" });
      t.packs.set(CREATIVE_EVALUATION_ID, {
        ...examplePack(CREATIVE_EVALUATION_ID),
        gates: examplePack().gates.map((gate) => ({ ...gate, passed: true })),
      });
      const response = await post(CREATIVE_EVALUATION_ID);
      expect((response.body as Body).verdict).toBe("insufficient_evidence");
      expect((response.body as Body).verifier_result).toBe("rejected");
      expect(t.adapter.calls).toHaveLength(2);
    });

    it("accepts the same verdict scale when the Label is winner and every gate passed", async () => {
      await setup([SCALE]);
      t.addEvaluation({ id: CAMPAIGN_EVALUATION_ID, label: "winner" });
      t.packs.set(CAMPAIGN_EVALUATION_ID, {
        ...examplePack(),
        gates: examplePack().gates.map((gate) => ({ ...gate, passed: true })),
      });
      const response = await post(CAMPAIGN_EVALUATION_ID);
      expect(response.body).toMatchObject({ verdict: "scale", verifier_result: "passed" });
    });
  });

  describe("the prompt", () => {
    it.each(LABELS)("never contains the current Label %s, in the first call or in the retry", async (label) => {
      await setup([SCALE, SCALE]);
      t.addEvaluation({ id: CAMPAIGN_EVALUATION_ID, label });
      await post(CAMPAIGN_EVALUATION_ID);
      expect(t.adapter.calls).toHaveLength(2);
      for (const call of t.adapter.calls) {
        const sent = `${call.input.system ?? ""}\n${call.input.user}`.toLowerCase();
        expect(sent).not.toContain(label);
      }
    });

    it("matches the committed snapshot", async () => {
      await setup([exampleOutput()]);
      await post(CAMPAIGN_EVALUATION_ID);
      const call = t.adapter.calls[0];
      expect({ system: call?.input.system, user: call?.input.user, temperature: call?.temperature }).toMatchSnapshot();
    });
  });

  describe("access", () => {
    it("turns away a caller without a session and one without the permission of the level", async () => {
      await setup([]);
      const viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
      const campaignOnly = await t.addUser("c", {
        roleCode: "viewer",
        grants: ["campaigns.request_recommendation"],
        allApps: true,
      });
      t.addEvaluation({ id: CREATIVE_EVALUATION_ID, level: "creative" });
      const anonymous = await t.request("POST", "/recommendations", {
        payload: { evaluation_id: CAMPAIGN_EVALUATION_ID },
      });
      expect([401, 403]).toContain(anonymous.status);
      expect((await post(CAMPAIGN_EVALUATION_ID, viewer)).status).toBe(403);
      const wrongLevel = await post(CREATIVE_EVALUATION_ID, campaignOnly);
      expect(wrongLevel).toEqual({
        status: 403,
        body: { code: "PERMISSION_DENIED", params: { permissions: ["creatives.request_recommendation"] } },
      });
      expect(t.adapter.calls).toHaveLength(0);
    });

    it("treats an Evaluation of another App as missing", async () => {
      await setup([exampleOutput()]);
      const sm = await t.addUser("sm", { roleCode: "operator", appIds: [APP_SM] });
      const bj = await t.addUser("bj", { roleCode: "operator", appIds: [APP_BJ] });
      expect(await post(CAMPAIGN_EVALUATION_ID, sm)).toEqual({ status: 404, body: { code: "EVALUATION_NOT_FOUND" } });
      expect((await post(CAMPAIGN_EVALUATION_ID, bj)).status).toBe(201);
    });

    it("validates the body", async () => {
      await setup([]);
      const bad = await t.request("POST", "/recommendations", {
        headers: operator,
        payload: { evaluation_id: "nope" },
      });
      expect(bad).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "evaluation_id" } } });
      expect(await post(UNKNOWN_ID)).toEqual({ status: 404, body: { code: "EVALUATION_NOT_FOUND" } });
    });
  });

  describe("when something upstream fails", () => {
    it("answers 503 and does not call the model when no Evidence Pack can be made", async () => {
      await setup([exampleOutput()]);
      await t.app.close();
      t = await createRecommendationsTestApp({
        replies: [exampleOutput()],
        packSource: { packFor: () => Promise.reject(new EvidencePackUnavailableError("down")) },
      });
      t.addEvaluation({ id: CAMPAIGN_EVALUATION_ID });
      operator = await t.addUser("operator", { roleCode: "operator", allApps: true });
      expect(await post(CAMPAIGN_EVALUATION_ID)).toEqual({ status: 503, body: { code: "EVIDENCE_PACK_UNAVAILABLE" } });
      expect(t.adapter.calls).toHaveLength(0);
    });

    it("does not trust a pack that belongs to another Evaluation", async () => {
      await setup([exampleOutput()]);
      t.packs.set(CAMPAIGN_EVALUATION_ID, examplePack(CREATIVE_EVALUATION_ID));
      expect(await post(CAMPAIGN_EVALUATION_ID)).toEqual({ status: 503, body: { code: "EVIDENCE_PACK_UNAVAILABLE" } });
      expect(t.adapter.calls).toHaveLength(0);
    });

    it("answers 429 AI_BUDGET_EXCEEDED and calls no provider when the day's budget is spent", async () => {
      await setup([exampleOutput()], { budget: "0" });
      const response = await post(CAMPAIGN_EVALUATION_ID);
      expect(response).toEqual({
        status: 429,
        body: { code: "AI_BUDGET_EXCEEDED", params: { purpose: "EVALUATION_EXPLAIN" } },
      });
      expect(t.adapter.calls).toHaveLength(0);
      expect(t.store.recommendations.size).toBe(0);
    });

    it("answers 503 AI_UNAVAILABLE when the provider fails, and stores nothing", async () => {
      await setup([new LlmProviderError("HTTP_5XX", 503)]);
      expect(await post(CAMPAIGN_EVALUATION_ID)).toEqual({ status: 503, body: { code: "AI_UNAVAILABLE" } });
      expect(t.store.recommendations.size).toBe(0);
    });
  });

  describe("PATCH accept or reject", () => {
    async function shown(): Promise<string> {
      const response = await post(CAMPAIGN_EVALUATION_ID);
      return (response.body as Body).id;
    }

    function patch(id: string, status: unknown, headers = operator) {
      return t.request("PATCH", `/recommendations/${id}`, { headers, payload: { status } });
    }

    it("accepts a shown Recommendation and records the user", async () => {
      await setup([exampleOutput()]);
      const id = await shown();
      const response = await patch(id, "accepted");
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id,
        status: "accepted",
        decided_by: "operator",
        verifier_result: "passed",
      });
      expect(t.audit.entries.at(-1)).toMatchObject({ action: "PATCH /api/v1/recommendations/{id}", entityId: id });
    });

    it("rejects a shown Recommendation", async () => {
      await setup([exampleOutput()]);
      const id = await shown();
      expect((await patch(id, "rejected")).body).toMatchObject({ status: "rejected", decided_by: "operator" });
    });

    it("does not change a decision twice", async () => {
      await setup([exampleOutput()]);
      const id = await shown();
      await patch(id, "accepted");
      expect(await patch(id, "rejected")).toEqual({ status: 409, body: { code: "RECOMMENDATION_ALREADY_DECIDED" } });
      expect(t.store.recommendations.get(id)?.status).toBe("accepted");
    });

    it("has nothing to decide on a Recommendation the verifier refused", async () => {
      await setup([HALLUCINATED, HALLUCINATED]);
      const id = await shown();
      expect(await patch(id, "accepted")).toEqual({ status: 409, body: { code: "RECOMMENDATION_NOT_VERIFIED" } });
    });

    it("validates the id and the status and hides other Apps", async () => {
      await setup([exampleOutput()]);
      const id = await shown();
      expect((await patch("not-a-uuid", "accepted")).status).toBe(400);
      expect(await patch(id, "shown")).toEqual({
        status: 400,
        body: { code: "VALIDATION_FAILED", params: { field: "status" } },
      });
      expect(await patch(UNKNOWN_ID, "accepted")).toEqual({ status: 404, body: { code: "RECOMMENDATION_NOT_FOUND" } });
      const sm = await t.addUser("sm", { roleCode: "operator", appIds: [APP_SM] });
      expect(await patch(id, "accepted", sm)).toEqual({ status: 404, body: { code: "RECOMMENDATION_NOT_FOUND" } });
      const viewer = await t.addUser("viewer", { roleCode: "viewer", allApps: true });
      expect((await patch(id, "accepted", viewer)).status).toBe(403);
    });
  });
});
