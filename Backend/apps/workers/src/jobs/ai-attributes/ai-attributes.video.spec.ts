import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { THUMBNAIL_PROMPT_VERSION, VIDEO_FACTS_PROMPT_VERSION } from "./prompt";
import { VIDEO_FACTS, candidate, gatewayRig, okThumbnail, videoFactsRef, type GatewayRig } from "./testing/fakes";
import { MemoryAiAttributeStore } from "./testing/memory-store";

const NOW = new Date("2026-12-19T03:00:00Z");
const CATALOG = {
  format: ["film", "ugc"],
  hook_type: ["conflict", "question"],
  cta: ["watch_now", "install_now"],
  pace_bucket: ["slow", "medium", "fast"],
};

describe("runAiAttributes with video facts", () => {
  let store: MemoryAiAttributeStore;
  let rig: GatewayRig;
  let warnings: string[];
  let thumbnails: string[];

  function deps(overrides: Partial<AiAttributesDeps> = {}): AiAttributesDeps {
    return {
      store,
      gateway: rig.gateway,
      fetchThumbnail: (url) => {
        thumbnails.push(url);
        return okThumbnail(url);
      },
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
    thumbnails = [];
  });

  it("measures pace and hook seconds, asks the model for the rest from the facts and keeps the evidence", async () => {
    store.candidates = [
      candidate("v1", {
        mediaKind: "video",
        wanted: ["format", "hook_type", "cta", "pace_bucket", "hook_seconds"],
        videoFacts: videoFactsRef(),
        enrichment: { summary: "Drama about a rich father", detectedHooks: ["slap"], visualStyle: ["cinematic"] },
      }),
    ];
    rig.provider.answer = {
      attributes: [
        { attribute: "format", value: "film", confidence: 0.95, evidence: [{ at_ms: 0, quote: "film footage" }] },
        {
          attribute: "hook_type",
          value: "conflict",
          confidence: 0.8,
          evidence: [{ at_ms: 400, quote: "Sudden slap between two men" }],
        },
        { attribute: "cta", value: "watch_now", confidence: 0.97, evidence: [{ at_ms: 27000, quote: "Tap to play" }] },
      ],
      summary_vi: "Ông chủ tát chàng trai trẻ trong văn phòng.",
    };
    const outcome = await runAiAttributes(deps());

    expect(thumbnails).toEqual([]);
    const input = rig.provider.calls[0]?.input;
    expect(input?.images).toBeUndefined();
    expect(input?.user).toContain("Video facts:");
    expect(input?.user).toContain('@27000 ms call to action (end_card): "Watch now"');
    expect(input?.user).toContain("Ads Management analysis (context only, may be wrong):");
    expect(input?.user).toContain("detected hooks: slap");
    expect(input?.user).toContain("- format: one of film, ugc");
    expect(input?.user).not.toContain("- pace_bucket:");
    expect(input?.user).not.toContain("- hook_seconds:");
    expect(input?.system).toMatch(/copied word for word/);

    expect(outcome).toMatchObject({ analyzed: 1, applied: 3, queued: 1, discarded: 1 });
    const saved = store.analyses.get("v1")?.write;
    expect(saved).toMatchObject({
      promptVersion: VIDEO_FACTS_PROMPT_VERSION,
      basis: "video_facts",
      summary: "Ông chủ tát chàng trai trẻ trong văn phòng.",
      asked: ["format", "hook_type", "cta", "pace_bucket", "hook_seconds"],
    });
    expect(saved?.rows).toEqual([
      {
        attribute: "pace_bucket",
        value: "fast",
        confidence: "1.000",
        basis: "video_facts",
        evidence: [{ at_ms: null, quote: "14 cuts, 4.66 cuts per 10 s" }],
      },
      {
        attribute: "hook_seconds",
        value: "0",
        confidence: "1.000",
        basis: "video_facts",
        evidence: [{ at_ms: 400, quote: "hook moment at 400 ms: Sudden slap between two men" }],
      },
      {
        attribute: "format",
        value: "film",
        confidence: "0.950",
        basis: "video_facts",
        evidence: [{ at_ms: 0, quote: "film footage" }],
      },
      {
        attribute: "hook_type",
        value: "conflict",
        confidence: "0.800",
        basis: "video_facts",
        evidence: [{ at_ms: 400, quote: "Sudden slap between two men" }],
      },
    ]);
  });

  it("drops a value whose evidence is missing or points outside the video", async () => {
    store.candidates = [candidate("v1", { wanted: ["format", "cta"], videoFacts: videoFactsRef() })];
    rig.provider.answer = {
      attributes: [
        { attribute: "format", value: "film", confidence: 0.99 },
        { attribute: "cta", value: "watch_now", confidence: 0.99, evidence: [{ at_ms: 99_000, quote: "Watch now" }] },
      ],
    };
    const outcome = await runAiAttributes(deps());
    expect(outcome).toMatchObject({ analyzed: 1, applied: 0, discarded: 2 });
    expect(store.analyses.get("v1")?.write?.rows).toEqual([]);
  });

  it("does not call the model when every wanted Attribute is measured", async () => {
    store.candidates = [candidate("v1", { wanted: ["pace_bucket", "hook_seconds"], videoFacts: videoFactsRef() })];
    const outcome = await runAiAttributes(deps());
    expect(rig.provider.calls).toHaveLength(0);
    expect(outcome).toMatchObject({ analyzed: 1, applied: 2 });
    expect(store.analyses.get("v1")?.write).toMatchObject({ aiRunId: null, summary: null, basis: "video_facts" });
  });

  it("fails the Creative without a paid call when the stored facts break the contract", async () => {
    const broken = { ...VIDEO_FACTS, edit: { cut_count: -1 } };
    store.candidates = [candidate("v1", { videoFacts: videoFactsRef("42", broken) })];
    const outcome = await runAiAttributes(deps());
    expect(rig.provider.calls).toHaveLength(0);
    expect(outcome.failed).toBe(1);
    expect(store.analyses.get("v1")).toMatchObject({ status: "failed", reason: "VIDEO_FACTS_INVALID", attempts: 1 });
    expect(warnings[0]).toContain("video facts of 42");
  });

  it("analyzes a thumbnail-analyzed Creative again once its facts are ready, once", async () => {
    store.candidates = [candidate("v1", { wanted: ["format"] })];
    rig.provider.answer = { attributes: [{ attribute: "format", value: "ugc", confidence: 0.95 }] };
    await runAiAttributes(deps());
    expect(store.analyses.get("v1")?.write?.promptVersion).toBe(THUMBNAIL_PROMPT_VERSION);
    expect(await runAiAttributes(deps())).toMatchObject({ considered: 0 });

    store.candidates = [candidate("v1", { wanted: ["format"], videoFacts: videoFactsRef() })];
    rig.provider.answer = {
      attributes: [{ attribute: "format", value: "film", confidence: 0.95, evidence: [{ at_ms: 0, quote: "film" }] }],
    };
    const again = await runAiAttributes(deps());
    expect(again).toMatchObject({ analyzed: 1, applied: 1 });
    expect(store.analyses.get("v1")?.write?.promptVersion).toBe(VIDEO_FACTS_PROMPT_VERSION);
    expect(await runAiAttributes(deps())).toMatchObject({ considered: 0 });
    expect(rig.provider.calls).toHaveLength(2);
  });

  it("claims a Creative whose thumbnail failed for good as soon as its facts are ready", async () => {
    store.candidates = [candidate("v1", { wanted: ["format"] })];
    store.analyses.set("v1", { status: "failed", attempts: 3, updatedAt: NOW, reason: "THUMBNAIL_UNAVAILABLE" });
    expect(await runAiAttributes(deps())).toMatchObject({ considered: 0 });
    store.candidates = [candidate("v1", { wanted: ["pace_bucket"], thumbnailUrl: null, videoFacts: videoFactsRef() })];
    expect(await runAiAttributes(deps())).toMatchObject({ analyzed: 1, applied: 1 });
  });

  it("passes the Ads Management analysis to the thumbnail prompt as context", async () => {
    store.candidates = [
      candidate("t1", { wanted: ["format"], enrichment: { summary: "A slap", detectedHooks: [], visualStyle: [] } }),
    ];
    await runAiAttributes(deps());
    const input = rig.provider.calls[0]?.input;
    expect(input?.images).toHaveLength(1);
    expect(input?.user).toContain("Ads Management analysis (context only, may be wrong):\n  summary: A slap");
    expect(input?.system).toContain("may be wrong");
  });
});
