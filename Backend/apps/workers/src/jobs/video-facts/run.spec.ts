import { LlmBudgetExceededError, LlmUnavailableError, type LlmGateway } from "@adintel/llm-gateway";
import { videoFactsSchema, type VideoFacts } from "@adintel/shared";

import { VIDEO_FACTS_VERSION } from "./facts";
import {
  runVideoFacts,
  type MediaInfo,
  type ProxyResult,
  type SourceResult,
  type VideoCredentialSource,
  type VideoFactsMedia,
} from "./run";

import type { ReadyWrite, VideoCandidate, VideoFactsFailure, VideoFactsStore } from "./types";

const NOW = new Date("2026-12-21T02:00:00Z");
const CONFIG = { minSpendUsd: "200", maxPerTick: 3 };
const CREDENTIAL = { token: "token", appId: "app", appSecret: "secret" };
const INFO: MediaInfo = { durationMs: 17_809, width: 270, height: 480, fps: 30, hasAudio: true };
const noFlag = { value: false, evidence_ms: null };

const ANSWER = {
  language: "en",
  audio: { has_speech: true, has_voiceover: true, has_music: true, sfx_notable: false },
  transcript: [{ start_ms: 500, end_ms: 2_400, speaker: "voiceover", text: "Pass your DMV test today" }],
  on_screen_text: [{ start_ms: 0, end_ms: 3_000, text: "DMV Practice Test", role: "headline" }],
  scenes: [
    {
      start_ms: 0,
      end_ms: 4_000,
      description: "a man studies at a desk",
      shot: "medium",
      setting: "office",
      people_count: 1,
      confidence: 0.9,
    },
  ],
  opening: {
    description: "a man holds a phone",
    first_frame: "face",
    first_speech_ms: 500,
    first_text_ms: 0,
    hook_moment_ms: 1_200,
    hook_moment_description: "he asks if the viewer can pass",
  },
  cta_moments: [{ start_ms: 16_000, channel: "end_card", text: "Install now" }],
  characters: [],
  proof_signals: [],
  production: {
    is_live_action: { value: true, evidence_ms: 100 },
    is_animation: noFlag,
    is_gameplay_capture: noFlag,
    is_screen_recording: noFlag,
    is_ugc_style: noFlag,
    is_slideshow: noFlag,
    is_film_footage: noFlag,
  },
};

function candidate(videoId: string): VideoCandidate {
  return { videoId, adAccountExternalId: "act_1", credentialId: "cred-1", spendUsd: "500" };
}

class FakeStore implements VideoFactsStore {
  ready = new Map<string, ReadyWrite>();
  failed = new Map<string, VideoFactsFailure>();
  bySha = new Map<string, VideoFacts>();
  constructor(private readonly queue: VideoCandidate[]) {}
  candidates = (): Promise<VideoCandidate[]> => Promise.resolve(this.queue);
  findReadyBySha = (sha256: string): Promise<VideoFacts | null> => Promise.resolve(this.bySha.get(sha256) ?? null);
  saveReady = (c: VideoCandidate, write: ReadyWrite): Promise<void> => {
    this.ready.set(c.videoId, write);
    return Promise.resolve();
  };
  saveFailed = (c: VideoCandidate, error: VideoFactsFailure): Promise<void> => {
    this.failed.set(c.videoId, error);
    return Promise.resolve();
  };
}

interface Setup {
  source?: SourceResult;
  proxy?: ProxyResult;
  probe?: () => Promise<MediaInfo>;
  generate?: LlmGateway["generate"];
  credentials?: VideoCredentialSource;
  bytes?: Buffer;
}

function setup(queue: VideoCandidate[], options: Setup = {}) {
  const store = new FakeStore(queue);
  const cleaned: string[] = [];
  const generateCalls: unknown[] = [];
  const makeProxyCalls: string[] = [];
  const media: VideoFactsMedia = {
    resolveSource: () =>
      Promise.resolve(options.source ?? { kind: "ok", url: "https://cdn.example/v.mp4", durationMs: 17_809 }),
    makeProxy: (url) => {
      makeProxyCalls.push(url);
      return Promise.resolve(
        options.proxy ?? {
          kind: "ok",
          path: "/tmp/adintel-vf-1.mp4",
          bytes: 504_925,
          cleanup: () => {
            cleaned.push("proxy");
            return Promise.resolve();
          },
        },
      );
    },
    probe: options.probe ?? (() => Promise.resolve(INFO)),
    sceneCuts: () => Promise.resolve([1_000, 5_000]),
    read: () => Promise.resolve(options.bytes ?? Buffer.from("proxy-bytes")),
    sweep: () => Promise.resolve({ removed: 2 }),
  };
  const gateway: LlmGateway = {
    generate:
      options.generate ??
      (((request: { schema: { parse(value: unknown): unknown } }) => {
        generateCalls.push(request);
        return Promise.resolve({
          output: request.schema.parse(ANSWER),
          usage: { provider: "gemini", model: "gemini-test" },
        });
      }) as unknown as LlmGateway["generate"]),
  };
  const credentials: VideoCredentialSource = options.credentials ?? {
    load: () => Promise.resolve({ status: "active", credential: CREDENTIAL }),
  };
  const warnings: string[] = [];
  const run = () =>
    runVideoFacts({
      store,
      gateway,
      credentials,
      media,
      config: CONFIG,
      clock: () => NOW,
      warn: (m) => warnings.push(m),
    });
  return { store, run, cleaned, generateCalls, makeProxyCalls, warnings };
}

const unavailable = (...reasons: string[]) =>
  new LlmUnavailableError(
    "CREATIVE_ATTRIBUTES",
    reasons.map((reason) => ({ provider: "gemini", model: "m", reason }) as never),
  );

describe("runVideoFacts", () => {
  it("streams the video, asks the model with the proxy, stores valid facts and deletes the proxy", async () => {
    const { store, run, cleaned, generateCalls, makeProxyCalls } = setup([candidate("v1")]);

    const outcome = await run();

    expect(outcome).toEqual({ status: "ran", analyzed: 1, reused: 0, failed: 0, skipped: 0, swept: 2, stopped: null });
    expect(makeProxyCalls).toEqual(["https://cdn.example/v.mp4"]);
    const request = generateCalls[0] as {
      purpose: string;
      input: { videos: { mimeType: string; dataBase64: string }[] };
    };
    expect(request.purpose).toBe("CREATIVE_ATTRIBUTES");
    expect(request.input.videos).toEqual([
      { mimeType: "video/mp4", dataBase64: Buffer.from("proxy-bytes").toString("base64") },
    ]);
    const saved = store.ready.get("v1");
    expect(saved?.sha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(() => videoFactsSchema.parse(saved?.facts)).not.toThrow();
    expect(saved?.facts.facts_version).toBe(VIDEO_FACTS_VERSION);
    expect(saved?.facts.edit.cut_count).toBe(2);
    expect(saved?.facts.model).toEqual({ provider: "gemini", model: "gemini-test" });
    expect(cleaned).toEqual(["proxy"]);
  });

  it("reuses the facts of a video with the same proxy instead of asking the model again", async () => {
    const first = setup([candidate("v1")]);
    await first.run();
    const written = first.store.ready.get("v1");
    if (written === undefined) throw new Error("the first run stored nothing");
    const facts = written.facts;
    const second = setup([candidate("v2")]);
    second.store.bySha.set(written.sha256, facts);

    const outcome = await second.run();

    expect(outcome).toMatchObject({ analyzed: 0, reused: 1 });
    expect(second.generateCalls).toHaveLength(0);
    expect(second.store.ready.get("v2")?.facts).toEqual(facts);
    expect(second.cleaned).toEqual(["proxy"]);
  });

  it("records not_permitted without making a proxy", async () => {
    const { store, run, makeProxyCalls } = setup([candidate("v1")], {
      source: { kind: "failed", error: "not_permitted" },
    });

    const outcome = await run();

    expect(outcome).toMatchObject({ failed: 1, stopped: null });
    expect(store.failed.get("v1")).toBe("not_permitted");
    expect(makeProxyCalls).toHaveLength(0);
  });

  it("records too_long from the length Meta reports, before any download", async () => {
    const { store, run, makeProxyCalls } = setup([candidate("v1")], {
      source: { kind: "ok", url: "https://cdn.example/v.mp4", durationMs: 600_000 },
    });

    await run();

    expect(store.failed.get("v1")).toBe("too_long");
    expect(makeProxyCalls).toHaveLength(0);
  });

  it("records too_long from the probe of the proxy and still deletes it", async () => {
    const { store, run, cleaned } = setup([candidate("v1")], {
      probe: () => Promise.resolve({ ...INFO, durationMs: 200_000 }),
    });

    await run();

    expect(store.failed.get("v1")).toBe("too_long");
    expect(cleaned).toEqual(["proxy"]);
  });

  it("records unsupported_codec when the proxy cannot be read, and deletes it", async () => {
    const { store, run, cleaned } = setup([candidate("v1")], { probe: () => Promise.reject(new Error("unreadable")) });

    await run();

    expect(store.failed.get("v1")).toBe("unsupported_codec");
    expect(cleaned).toEqual(["proxy"]);
  });

  it("stops the tick, recording nothing, when Meta is unavailable", async () => {
    const { store, run, warnings } = setup([candidate("v1"), candidate("v2")], {
      source: { kind: "retry", reason: "RATE_LIMIT" },
    });

    const outcome = await run();

    expect(outcome).toMatchObject({ stopped: "meta_unavailable", analyzed: 0, failed: 0 });
    expect(warnings).toEqual(["video-facts video=v1 Meta unavailable (RATE_LIMIT)"]);
    expect(store.failed.size + store.ready.size).toBe(0);
  });

  it("stops the tick when ffmpeg is missing", async () => {
    const { store, run } = setup([candidate("v1")], { proxy: { kind: "skipped", reason: "no_ffmpeg" } });

    expect(await run()).toMatchObject({ stopped: "no_ffmpeg" });
    expect(store.failed.size + store.ready.size).toBe(0);
  });

  it("records a proxy failure of the video", async () => {
    const { store, run } = setup([candidate("v1")], { proxy: { kind: "failed", error: "source_unavailable" } });

    await run();

    expect(store.failed.get("v1")).toBe("source_unavailable");
  });

  it("skips a candidate whose Meta credential is unusable", async () => {
    const { store, run, warnings } = setup([candidate("v1")], {
      credentials: { load: () => Promise.resolve({ status: "unusable", reason: "disabled" }) },
    });

    expect(await run()).toMatchObject({ skipped: 1, failed: 0 });
    expect(store.failed.size + store.ready.size).toBe(0);
    expect(warnings).toEqual(["video-facts video=v1 Meta credential is disabled"]);
  });

  it("stops when the daily budget is spent and records nothing, deleting the proxy", async () => {
    const { store, run, cleaned } = setup([candidate("v1"), candidate("v2")], {
      generate: () => Promise.reject(new LlmBudgetExceededError("CREATIVE_ATTRIBUTES")),
    });

    expect(await run()).toMatchObject({ stopped: "budget_exhausted", analyzed: 0 });
    expect(store.failed.size + store.ready.size).toBe(0);
    expect(cleaned).toEqual(["proxy"]);
  });

  it("records model_error when every attempt failed on the model's own output", async () => {
    const { store, run } = setup([candidate("v1")], {
      generate: () => Promise.reject(unavailable("OUTPUT_SCHEMA_MISMATCH", "OUTPUT_TRUNCATED")),
    });

    await run();

    expect(store.failed.get("v1")).toBe("model_error");
  });

  it("records timeout when every attempt timed out, so a heavy video does not block the queue head", async () => {
    const { store, run } = setup([candidate("v1")], { generate: () => Promise.reject(unavailable("TIMEOUT")) });

    await run();

    expect(store.failed.get("v1")).toBe("timeout");
  });

  it("skips a video on a provider failure and stops after two in a row, recording nothing", async () => {
    const { store, run, warnings } = setup([candidate("v1"), candidate("v2"), candidate("v3")], {
      generate: () => Promise.reject(unavailable("HTTP_5XX")),
    });

    const outcome = await run();

    expect(outcome).toMatchObject({ skipped: 1, stopped: "provider_unavailable", analyzed: 0 });
    expect(store.failed.size + store.ready.size).toBe(0);
    expect(warnings).toEqual([
      "video-facts video=v1 provider unavailable",
      "video-facts video=v2 provider unavailable",
    ]);
  });

  it("records model_error when the answer parses but breaks the facts schema", async () => {
    const { store, run } = setup([candidate("v1")], {
      generate: (() =>
        Promise.resolve({
          output: { ...ANSWER, scenes: [], opening: undefined },
          usage: { provider: "gemini", model: "gemini-test" },
        })) as unknown as LlmGateway["generate"],
    });

    await run();

    expect(store.failed.get("v1")).toBe("model_error");
  });
});
