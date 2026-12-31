import { LlmUnavailableError } from "@adintel/llm-gateway";

import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { THUMBNAIL_PROMPT_VERSION } from "./prompt";
import { COST_PER_CALL_USD, candidate, gatewayRig, okThumbnail, type GatewayRig } from "./testing/fakes";
import { MemoryAiAttributeStore } from "./testing/memory-store";
import { ThumbnailError } from "./thumbnail";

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

  it("caps thumbnail values at 0.5, drops guesses below 0.7 and records one CREATIVE_ATTRIBUTES run", async () => {
    store.candidates = [candidate("c1")];
    rig.provider.answer = {
      attributes: [
        { attribute: "format", value: "ugc", confidence: 0.95, evidence: [{ at_ms: 1200, quote: " UGC selfie " }] },
        { attribute: "hook_type", value: "question", confidence: 0.8 },
        { attribute: "hook_seconds", value: "2", confidence: 0.4 },
      ],
    };
    const outcome = await runAiAttributes(deps());
    expect(outcome).toEqual({
      considered: 1,
      skipped: 0,
      analyzed: 1,
      failed: 0,
      applied: 0,
      queued: 2,
      discarded: 1,
      named: 0,
      stopped: "completed",
    });
    const saved = store.analyses.get("c1")?.write;
    expect(saved?.rows).toEqual([
      {
        attribute: "format",
        value: "ugc",
        confidence: "0.500",
        basis: "thumbnail",
        evidence: [{ at_ms: null, quote: "UGC selfie" }],
      },
      { attribute: "hook_type", value: "question", confidence: "0.500", basis: "thumbnail", evidence: [] },
    ]);
    expect(saved?.aiRunId).toBe(rig.ledger.runs[0]?.id);
    expect(saved).toMatchObject({ promptVersion: "attrs-v3-thumbnail", basis: "thumbnail" });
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

  it("sends the Creative name and media kind and lets the model read the name tokens", async () => {
    const name = "DRAMAX-JN_Film_WW_en_211026_9x16 (3)";
    store.candidates = [candidate("c1", { displayName: name, mediaKind: "video", wanted: ["format"] })];
    await runAiAttributes(deps());
    const input = rig.provider.calls[0]?.input;
    expect(input?.user).toContain(`Creative name: ${name}`);
    expect(input?.user).toContain("Media kind: video");
    expect(input?.system).toMatch(/name tokens/i);
    expect(input?.system).toContain("summary_vi");
  });

  it("keeps the Vietnamese summary the model wrote, trimmed", async () => {
    store.candidates = [candidate("c1")];
    rig.provider.answer = {
      attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }],
      summary_vi: "  Nữ chính bị tát giữa tiệc cưới. Tổng tài xuất hiện.  ",
    };
    await runAiAttributes(deps());
    expect(store.analyses.get("c1")?.write?.summary).toBe("Nữ chính bị tát giữa tiệc cưới. Tổng tài xuất hiện.");
  });

  it("stores no summary when the model gives none or only spaces", async () => {
    store.candidates = [candidate("c1"), candidate("c2")];
    rig.provider.answer = { attributes: [], summary_vi: "   " };
    await runAiAttributes(deps({ config: { batchSize: 1 } }));
    rig.provider.answer = { attributes: [], summary_vi: null };
    await runAiAttributes(deps());
    expect(store.analyses.get("c1")?.write?.summary).toBeNull();
    expect(store.analyses.get("c2")?.write?.summary).toBeNull();
  });

  it("asks again about a Creative analyzed by an older prompt version, once per version", async () => {
    store.candidates = [candidate("c1")];
    store.analyses.set("c1", {
      status: "analyzed",
      attempts: 0,
      updatedAt: NOW,
      write: {
        creativeId: "c1",
        claimId: "old",
        aiRunId: "run-old",
        promptVersion: "attrs-v1",
        basis: "thumbnail",
        asked: [],
        summary: null,
        rows: [],
        applied: 0,
        queued: 0,
        discarded: 0,
      },
    });
    const first = await runAiAttributes(deps());
    const second = await runAiAttributes(deps());
    expect(first.analyzed).toBe(1);
    expect(second.considered).toBe(0);
    expect(rig.provider.calls).toHaveLength(1);
    expect(store.analyses.get("c1")?.write?.promptVersion).toBe(THUMBNAIL_PROMPT_VERSION);
  });

  it("gives a re-asked Creative its earlier analysis back when the budget runs out", async () => {
    rig = gatewayRig("0");
    store.candidates = [candidate("c1")];
    const earlier = {
      creativeId: "c1",
      claimId: "old",
      aiRunId: "run-old",
      promptVersion: "attrs-v1",
      basis: "thumbnail" as const,
      asked: [],
      summary: "Cũ.",
      rows: [],
      applied: 0,
      queued: 0,
      discarded: 0,
    };
    store.analyses.set("c1", { status: "analyzed", attempts: 0, updatedAt: NOW, write: earlier });
    const outcome = await runAiAttributes(deps());
    expect(outcome.stopped).toBe("budget_exhausted");
    expect(store.analyses.get("c1")).toMatchObject({ status: "analyzed", write: earlier });
  });

  it("labels aspect_ratio from a ratio token in the Creative name and never asks the model for it", async () => {
    store.catalog = { ...CATALOG, aspect_ratio: ["9x16", "1x1"] };
    store.ratioNames = [
      { creativeId: "c1", displayName: "DRAMAX-JN_Film_WW_en_211026_9x16 (3)" },
      { creativeId: "n2", displayName: "Promo_4x3" },
    ];
    store.candidates = [candidate("c1", { wanted: ["format", "aspect_ratio"] })];
    const outcome = await runAiAttributes(deps());
    expect(outcome.named).toBe(1);
    expect(store.nameRatios).toEqual(new Map([["c1", "9x16"]]));
    const user = rig.provider.calls[0]?.input.user ?? "";
    expect(user).toContain("- format:");
    expect(user).not.toContain("- aspect_ratio:");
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

  describe("when runs overlap", () => {
    it("sends a Creative to the model once even when two ticks pick it at the same time", async () => {
      store.candidates = [candidate("c1"), candidate("c2")];
      rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
      let releaseThumbnails: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        releaseThumbnails = resolve;
      });
      const slow = deps({
        fetchThumbnail: async (url) => {
          await gate;
          return okThumbnail(url);
        },
      });
      const first = runAiAttributes(slow);
      const second = runAiAttributes(slow);
      await new Promise((resolve) => setImmediate(resolve));
      releaseThumbnails();
      const outcomes = await Promise.all([first, second]);
      expect(rig.provider.calls).toHaveLength(2);
      expect(outcomes.map((outcome) => outcome.analyzed).reduce((a, b) => a + b, 0)).toBe(2);
      expect(outcomes.map((outcome) => outcome.skipped).reduce((a, b) => a + b, 0)).toBe(2);
      expect(store.analyses.get("c1")?.status).toBe("analyzed");
      expect(store.analyses.get("c2")?.status).toBe("analyzed");
    });

    it("skips a Creative another run holds a live lease on", async () => {
      store.candidates = [candidate("c1")];
      const other = await store.claim({
        creativeId: "c1",
        promptVersion: THUMBNAIL_PROMPT_VERSION,
        withVideoFacts: false,
        thumbnailUrl: null,
        now: NOW,
        leaseMs: 60_000,
        maxFailedAttempts: 3,
        retryAfterMs: 1,
        providerRetryAfterMs: 1,
      });
      expect(other).not.toBeNull();
      const outcome = await runAiAttributes(deps());
      expect(outcome).toMatchObject({ considered: 0, analyzed: 0 });
      expect(rig.provider.calls).toHaveLength(0);
    });

    it("takes over a lease that expired and drops the late answer of the run that lost it", async () => {
      store.candidates = [candidate("c1")];
      rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
      const takeover = deps({
        fetchThumbnail: async (url) => {
          const later = new Date(NOW.getTime() + 60 * 60 * 1000);
          await store.claim({
            creativeId: "c1",
            promptVersion: THUMBNAIL_PROMPT_VERSION,
            withVideoFacts: false,
            thumbnailUrl: null,
            now: later,
            leaseMs: 60_000,
            maxFailedAttempts: 3,
            retryAfterMs: 1,
            providerRetryAfterMs: 1,
          });
          return okThumbnail(url);
        },
      });
      const outcome = await runAiAttributes(takeover);
      expect(outcome.analyzed).toBe(0);
      expect(store.analyses.get("c1")?.status).toBe("in_progress");
      expect(warnings.some((warning) => warning.includes("claim lost"))).toBe(true);
    });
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
          fetchThumbnail: (url) =>
            url.includes("c1") ? Promise.reject(new ThumbnailError("HTTP_STATUS")) : okThumbnail(url),
        }),
      );
      expect(outcome).toMatchObject({ considered: 2, analyzed: 1, failed: 1, stopped: "completed" });
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "THUMBNAIL_UNAVAILABLE" });
      expect(warnings).toEqual(["ai-attributes creative=c1 thumbnail unavailable: HTTP_STATUS"]);
    });

    it("tries again after the maximum attempts when the Ad Platform sent another thumbnail", async () => {
      store.candidates = [candidate("c1")];
      const failing = (at: string): AiAttributesDeps =>
        deps({ clock: () => new Date(at), fetchThumbnail: () => Promise.reject(new Error("down")) });
      for (const at of ["2026-12-14T00:00:00Z", "2026-12-14T07:00:00Z", "2026-12-14T14:00:00Z"]) {
        await runAiAttributes(failing(at));
      }
      store.candidates = [{ ...candidate("c1"), thumbnailUrl: "https://cdn.example/c1-new.png" }];
      const tooSoon = await runAiAttributes(deps({ clock: () => new Date("2026-12-14T15:00:00Z") }));
      expect(tooSoon.considered).toBe(0);
      const replaced = await runAiAttributes(deps({ clock: () => new Date("2026-12-14T21:00:00Z") }));
      expect(replaced.analyzed).toBe(1);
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
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "AI_UNAVAILABLE", attempts: 0 });
    });

    it("never gives up on a Creative because of a provider-wide outage, however long it lasts", async () => {
      store.candidates = [candidate("c1")];
      rig.provider.answer = "http500";
      const start = NOW.getTime();
      for (let hour = 0; hour < 48; hour += 1) {
        await runAiAttributes(deps({ clock: () => new Date(start + hour * 3600_000) }));
      }
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "AI_UNAVAILABLE", attempts: 0 });
      const tooSoon = await runAiAttributes(deps({ clock: () => new Date(start + 47 * 3600_000 + 60_000) }));
      expect(tooSoon.considered).toBe(0);

      rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
      const recovered = await runAiAttributes(deps({ clock: () => new Date(start + 49 * 3600_000) }));
      expect(recovered.analyzed).toBe(1);
      expect(store.analyses.get("c1")?.status).toBe("analyzed");
    });

    it("counts an answer that never fits the schema against the Creative and gives up after the maximum", async () => {
      store.candidates = [candidate("c1"), candidate("c2")];
      const mismatch = {
        generate: () =>
          Promise.reject(
            new LlmUnavailableError("CREATIVE_ATTRIBUTES", [
              { provider: "gemini", model: "fake-model", reason: "OUTPUT_SCHEMA_MISMATCH" },
              { provider: "openai", model: "fake-model", reason: "OUTPUT_NOT_JSON" },
            ]),
          ),
      };
      const start = NOW.getTime();
      for (let day = 0; day < 4; day += 1) {
        await runAiAttributes(deps({ gateway: mismatch, clock: () => new Date(start + day * 86_400_000) }));
      }
      expect(store.analyses.get("c1")).toMatchObject({ status: "failed", reason: "AI_OUTPUT_INVALID", attempts: 3 });
      expect(store.analyses.get("c2")).toMatchObject({ attempts: 3 });
      const after = await runAiAttributes(deps({ gateway: mismatch, clock: () => new Date(start + 5 * 86_400_000) }));
      expect(after.considered).toBe(0);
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

  describe("when the catalog has no active value for an Attribute", () => {
    it("leaves that Attribute out of the prompt", async () => {
      store.catalog = { format: ["ugc"], hook_type: [] };
      store.candidates = [candidate("c1", { wanted: ["format", "hook_type", "concept"] })];
      await runAiAttributes(deps());
      const user = rig.provider.calls[0]?.input.user ?? "";
      expect(user).toContain("- format: one of ugc");
      expect(user).not.toContain("hook_type");
      expect(user).not.toContain("concept");
    });

    it("skips a Creative with nothing left to ask and keeps it unmarked for when the catalog grows", async () => {
      store.catalog = {};
      store.candidates = [candidate("c1", { wanted: ["format", "hook_type"] })];
      const outcome = await runAiAttributes(deps());
      expect(outcome).toMatchObject({ considered: 1, skipped: 1, analyzed: 0 });
      expect(rig.provider.calls).toHaveLength(0);
      expect(store.analyses.size).toBe(0);
    });
  });

  it("respects the batch size", async () => {
    store.candidates = [candidate("c1"), candidate("c2"), candidate("c3")];
    const outcome = await runAiAttributes(deps({ config: { batchSize: 2 } }));
    expect(outcome.considered).toBe(2);
  });
});
