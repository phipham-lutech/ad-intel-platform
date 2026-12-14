import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { COST_PER_CALL_USD, candidate, gatewayRig, okThumbnail, type GatewayRig } from "./testing/fakes";
import { MemoryAiAttributeStore } from "./testing/memory-store";

const NOW = new Date("2026-12-14T03:00:00Z");
const CATALOG = { format: ["ugc", "motion"], hook_type: ["question", "shock"] };

describe("runAiAttributes", () => {
  let store: MemoryAiAttributeStore;
  let rig: GatewayRig;
  let warnings: string[];

  function deps(overrides: Partial<AiAttributesDeps> = {}): AiAttributesDeps {
    return {
      store,
      gateway: rig.gateway,
      fetchThumbnail: okThumbnail,
      clock: () => NOW,
      warn: (message) => warnings.push(message),
      ...overrides,
    };
  }

  beforeEach(() => {
    store = new MemoryAiAttributeStore();
    store.catalog = CATALOG;
    rig = gatewayRig("10");
    warnings = [];
  });

  it("applies, queues and drops each value by confidence and records one CREATIVE_ATTRIBUTES run", async () => {
    store.candidates = [candidate("c1")];
    rig.provider.answer = {
      attributes: [
        { attribute: "format", value: "ugc", confidence: 0.95 },
        { attribute: "hook_type", value: "question", confidence: 0.8 },
        { attribute: "hook_seconds", value: "2", confidence: 0.4 },
      ],
    };
    const outcome = await runAiAttributes(deps());
    expect(outcome).toEqual({
      considered: 1,
      analyzed: 1,
      failed: 0,
      applied: 1,
      queued: 1,
      discarded: 1,
      stopped: "completed",
    });
    const saved = store.analyses.get("c1")?.write;
    expect(saved?.rows).toEqual([
      { attribute: "format", value: "ugc", confidence: "0.950" },
      { attribute: "hook_type", value: "question", confidence: "0.800" },
    ]);
    expect(saved?.aiRunId).toBe(rig.ledger.runs[0]?.id);
    expect(saved?.promptVersion).toBe("attrs-v1");
    expect(rig.ledger.runs.map((run) => run.purpose)).toEqual(["CREATIVE_ATTRIBUTES"]);
  });

  it("asks only for the wanted attributes and sends the thumbnail", async () => {
    store.candidates = [candidate("c1", { wanted: ["format"] })];
    await runAiAttributes(deps());
    const call = rig.provider.calls[0];
    expect(call?.input.images).toEqual([{ mimeType: "image/png", dataBase64: "AAAA" }]);
    expect(call?.input.user).toContain("- format: one of ugc, motion");
    expect(call?.input.user).not.toContain("hook_type");
  });

  it("never calls the model twice for one Creative, even when every value was dropped", async () => {
    store.candidates = [candidate("c1")];
    rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.1 }] };
    const first = await runAiAttributes(deps());
    const second = await runAiAttributes(deps());
    expect(first.analyzed).toBe(1);
    expect(second).toMatchObject({ considered: 0, analyzed: 0, stopped: "completed" });
    expect(rig.provider.calls).toHaveLength(1);
    expect(store.analyses.get("c1")?.status).toBe("analyzed");
  });

  it("keeps the first answer when a parallel run analyzed the same Creative meanwhile", async () => {
    store.candidates = [candidate("c1")];
    rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
    const racing = deps({
      fetchThumbnail: async () => {
        await store.saveAnalysis({
          creativeId: "c1",
          aiRunId: "other",
          promptVersion: "attrs-v1",
          rows: [],
          applied: 0,
          queued: 0,
          discarded: 0,
        });
        return { mimeType: "image/png", dataBase64: "AAAA" };
      },
    });
    const outcome = await runAiAttributes(racing);
    expect(outcome.analyzed).toBe(0);
    expect(outcome.applied).toBe(0);
    expect(store.analyses.get("c1")?.write?.aiRunId).toBe("other");
  });

  describe("when the daily AI budget is spent", () => {
    it("stops without an error, without calling the provider and without marking any Creative", async () => {
      rig = gatewayRig("0");
      store.candidates = [candidate("c1"), candidate("c2")];
      const outcome = await runAiAttributes(deps());
      expect(outcome).toMatchObject({ analyzed: 0, failed: 0, stopped: "budget_exhausted" });
      expect(rig.provider.calls).toHaveLength(0);
      expect(store.analyses.size).toBe(0);
    });

    it("treats a purpose without a configured budget as spent", async () => {
      rig = gatewayRig(null);
      store.candidates = [candidate("c1")];
      await expect(runAiAttributes(deps())).resolves.toMatchObject({ stopped: "budget_exhausted" });
      expect(rig.provider.calls).toHaveLength(0);
    });

    it("keeps what was analyzed before the budget ran out and picks the rest up on the next tick", async () => {
      rig = gatewayRig("0.05");
      store.candidates = [candidate("c1"), candidate("c2"), candidate("c3"), candidate("c4")];
      rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
      const first = await runAiAttributes(deps());
      expect(first).toMatchObject({ analyzed: 2, stopped: "budget_exhausted" });
      expect(rig.ledger.runs.map((run) => run.costUsd)).toEqual([COST_PER_CALL_USD, COST_PER_CALL_USD]);
      expect([...store.analyses.keys()]).toEqual(["c1", "c2"]);

      rig.ledger.setDailyLimit("CREATIVE_ATTRIBUTES", "10");
      const second = await runAiAttributes(deps());
      expect(second).toMatchObject({ considered: 2, analyzed: 2, stopped: "completed" });
      expect([...store.analyses.keys()]).toEqual(["c1", "c2", "c3", "c4"]);
    });
  });

  describe("when a Creative cannot be analyzed", () => {
    it("records a failed attempt for an unreachable thumbnail and goes on with the next Creative", async () => {
      store.candidates = [candidate("c1"), candidate("c2")];
      const outcome = await runAiAttributes(
        deps({
          fetchThumbnail: (url) => (url.includes("c1") ? Promise.reject(new Error("HTTP_STATUS")) : okThumbnail(url)),
        }),
      );
      expect(outcome).toMatchObject({ considered: 2, analyzed: 1, failed: 1, stopped: "completed" });
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "THUMBNAIL_UNAVAILABLE" });
      expect(warnings).toHaveLength(1);
    });

    it("retries a failed Creative after the cool-down and gives up after the maximum attempts", async () => {
      store.candidates = [candidate("c1")];
      const failing = (at: string): AiAttributesDeps =>
        deps({ clock: () => new Date(at), fetchThumbnail: () => Promise.reject(new Error("down")) });
      await runAiAttributes(failing("2026-12-14T00:00:00Z"));
      const tooSoon = await runAiAttributes(failing("2026-12-14T01:00:00Z"));
      expect(tooSoon.considered).toBe(0);
      const second = await runAiAttributes(failing("2026-12-14T07:00:00Z"));
      expect(second.failed).toBe(1);
      const third = await runAiAttributes(failing("2026-12-14T14:00:00Z"));
      expect(third.failed).toBe(1);
      const fourth = await runAiAttributes(failing("2026-12-15T00:00:00Z"));
      expect(fourth.considered).toBe(0);
      expect(store.analyses.get("c1")?.attempts).toBe(3);
    });

    it("stops the tick after consecutive provider outages instead of failing every Creative", async () => {
      store.candidates = [candidate("c1"), candidate("c2"), candidate("c3"), candidate("c4")];
      rig.provider.answer = "http500";
      const outcome = await runAiAttributes(deps());
      expect(outcome).toMatchObject({ considered: 3, analyzed: 0, failed: 3, stopped: "provider_unavailable" });
      expect(store.analyses.get("c4")).toBeUndefined();
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "AI_UNAVAILABLE" });
    });

    it("lets an error that is not a provider or budget problem fail the job", async () => {
      store.candidates = [candidate("c1")];
      const broken = {
        generate: () => Promise.reject(new Error("config exploded")),
      };
      await expect(runAiAttributes(deps({ gateway: broken }))).rejects.toThrow("config exploded");
      expect(store.analyses.size).toBe(0);
    });
  });

  it("respects the batch size", async () => {
    store.candidates = [candidate("c1"), candidate("c2"), candidate("c3")];
    const outcome = await runAiAttributes(deps({ config: { batchSize: 2 } }));
    expect(outcome.considered).toBe(2);
  });
});
