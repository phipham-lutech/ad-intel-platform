import { videoFactsSchema } from "@adintel/shared";

import {
  FACTS_LIMITS,
  OPENING_WINDOW_MS,
  SCENE_THRESHOLD,
  VIDEO_FACTS_VERSION,
  VideoFactsShapeError,
  assembleVideoFacts,
  editFromCuts,
  toModelVideoFacts,
  videoFactsOutputSchema,
  videoFactsPrompt,
} from "./index";

const DURATION = 17_809;

const noFlag = { value: false, evidence_ms: null };

function answer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
    characters: [
      {
        label: "man_1",
        role: "lead",
        apparent_age_band: "adult",
        is_human: true,
        description: "a man in a blue shirt",
        screen_time_ms: 12_000,
        first_seen_ms: 0,
        confidence: 0.8,
      },
    ],
    proof_signals: [{ start_ms: 9_000, type: "rating", text: "4.8★" }],
    production: {
      is_live_action: { value: true, evidence_ms: 100 },
      is_animation: noFlag,
      is_gameplay_capture: noFlag,
      is_screen_recording: noFlag,
      is_ugc_style: noFlag,
      is_slideshow: noFlag,
      is_film_footage: noFlag,
    },
    ...overrides,
  };
}

const INPUT = {
  kind: "proxy",
  width: 270,
  height: 480,
  fps: 30,
  duration_ms: DURATION,
  has_audio: true,
  bytes: 504_925,
};

function assemble(described: ReturnType<typeof toModelVideoFacts>, cutsMs: number[] = [1_200, 4_000, 9_500]) {
  return assembleVideoFacts({
    described,
    input: INPUT as never,
    cutsMs,
    model: { provider: "gemini", model: "gemini-2.5-flash" },
    analyzedAt: new Date("2026-12-21T03:00:00.000Z"),
  });
}

describe("toModelVideoFacts", () => {
  it("keeps a valid answer and fills the opening window", () => {
    const facts = toModelVideoFacts(answer(), DURATION);
    expect(facts.opening.window_ms).toBe(OPENING_WINDOW_MS);
    expect(facts.transcript[0]).toEqual({
      start_ms: 500,
      end_ms: 2_400,
      speaker: "voiceover",
      text: "Pass your DMV test today",
    });
    expect(facts.production.is_live_action).toEqual({ value: true, evidence_ms: 100 });
  });

  it("cuts text over the limit and collapses whitespace", () => {
    const long = `${"a ".repeat(400)}end`;
    const facts = toModelVideoFacts(
      answer({ transcript: [{ start_ms: 0, end_ms: 1, speaker: "unknown", text: long }] }),
      DURATION,
    );
    expect(facts.transcript[0]?.text.length).toBe(FACTS_LIMITS.transcript.text);
    expect(facts.transcript[0]?.text).not.toContain("  ");
  });

  it("clamps timestamps into [0, duration] and keeps spans ordered", () => {
    const facts = toModelVideoFacts(
      answer({
        scenes: [
          {
            start_ms: 17_000,
            end_ms: 99_999,
            description: "late scene",
            shot: "wide",
            setting: null,
            people_count: 2.4,
            confidence: 1.7,
          },
        ],
        opening: { ...(answer().opening as object), hook_moment_ms: 50_000 },
      }),
      DURATION,
    );
    expect(facts.scenes[0]).toMatchObject({ start_ms: 17_000, end_ms: DURATION, people_count: 2, confidence: 1 });
    expect(facts.opening.hook_moment_ms).toBe(DURATION);
  });

  it("drops empty items, caps the list and nulls the language when it is not a BCP 47 tag", () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({
      start_ms: i,
      end_ms: i + 1,
      speaker: "unknown",
      text: `w${String(i)}`,
    }));
    const facts = toModelVideoFacts(
      answer({
        language: "not a tag!",
        transcript: [...rows, { start_ms: 0, end_ms: 1, speaker: "unknown", text: "   " }],
      }),
      DURATION,
    );
    expect(facts.language).toBeNull();
    expect(facts.transcript).toHaveLength(FACTS_LIMITS.transcript.items);
  });

  it("drops the evidence of a production flag that is false", () => {
    const facts = toModelVideoFacts(
      answer({ production: { ...(answer().production as object), is_animation: { value: false, evidence_ms: 300 } } }),
      DURATION,
    );
    expect(facts.production.is_animation).toEqual({ value: false, evidence_ms: null });
  });

  it("defaults the optional arrays and nullable fields the model leaves out", () => {
    const rest = Object.fromEntries(
      Object.entries(answer()).filter(([key]) => !["transcript", "cta_moments", "language"].includes(key)),
    );
    const facts = toModelVideoFacts(rest, DURATION);
    expect(facts.transcript).toEqual([]);
    expect(facts.cta_moments).toEqual([]);
    expect(facts.language).toBeNull();
  });

  it("throws a shape error for a wrong enum value without leaking the video text", () => {
    const bad = answer({ scenes: [{ ...(answer().scenes as object[])[0], shot: "extreme_close" }] });
    expect(() => toModelVideoFacts(bad, DURATION)).toThrow(VideoFactsShapeError);
    expect(() => toModelVideoFacts(bad, DURATION)).toThrow(/scenes\.0\.shot/);
    expect(() => toModelVideoFacts(bad, DURATION)).not.toThrow(/extreme_close|studies/);
  });

  it.each([
    ["a string", "not json"],
    ["null", null],
    ["an array", []],
    ["a wrong type", answer({ audio: "loud" })],
  ])("throws a shape error for %s", (_name, value) => {
    expect(() => toModelVideoFacts(value, DURATION)).toThrow(VideoFactsShapeError);
  });
});

describe("assembleVideoFacts", () => {
  it("joins the described part with the measured part into facts the contract schema accepts", () => {
    const facts = assemble(toModelVideoFacts(answer(), DURATION));
    expect(videoFactsSchema.safeParse(facts).success).toBe(true);
    expect(facts.facts_version).toBe(VIDEO_FACTS_VERSION);
    expect(facts.analyzed_at).toBe("2026-12-21T03:00:00.000Z");
    expect(facts.model).toEqual({ provider: "gemini", model: "gemini-2.5-flash" });
    expect(facts.input.bytes).toBe(504_925);
    expect(facts.edit).toEqual({
      cut_count: 3,
      cuts_per_10s: 1.68,
      first_cut_ms: 1_200,
      scene_threshold: SCENE_THRESHOLD,
    });
  });

  it("throws a shape error with the path only when the joined facts break the contract", () => {
    const described = toModelVideoFacts(answer(), DURATION);
    expect(() =>
      assembleVideoFacts({
        described,
        input: { ...INPUT, duration_ms: 0 } as never,
        cutsMs: [],
        model: { provider: "gemini", model: "m" },
        analyzedAt: new Date(),
      }),
    ).toThrow(/input\.duration_ms/);
  });
});

describe("editFromCuts", () => {
  it("ignores times outside [1, duration], de-duplicates and rounds", () => {
    expect(editFromCuts([0, 0.4, 2_000.2, 2_000.4, 5_000, 99_999], 10_000)).toEqual({
      cut_count: 2,
      cuts_per_10s: 2,
      first_cut_ms: 2_000,
      scene_threshold: SCENE_THRESHOLD,
    });
  });

  it("has no first cut when nothing was counted", () => {
    expect(editFromCuts([], DURATION)).toMatchObject({ cut_count: 0, cuts_per_10s: 0, first_cut_ms: null });
  });
});

describe("videoFactsOutputSchema", () => {
  const schema = videoFactsOutputSchema(DURATION);
  const json = JSON.stringify(schema.jsonSchema);

  it("is named video_facts and parses with the clamping", () => {
    expect(schema.name).toBe("video_facts");
    expect(schema.parse(answer()).opening.window_ms).toBe(OPENING_WINDOW_MS);
  });

  it("carries no key the gateway or Gemini cannot take: refs, size bounds and defaults", () => {
    for (const key of [
      "$ref",
      "$defs",
      "$schema",
      "maxItems",
      "minItems",
      "maxLength",
      "minLength",
      "minimum",
      "maximum",
      "default",
    ]) {
      expect(json).not.toContain(`"${key}"`);
    }
  });

  it("asks for integer milliseconds and lists every key as required", () => {
    const root = schema.jsonSchema as unknown as {
      required: string[];
      properties: {
        transcript: { items: { properties: { start_ms: { type: string } } } };
        scenes: { items: { properties: { confidence: { type: string } } } };
      };
    };
    expect(root.required).toEqual(expect.arrayContaining(["language", "audio", "transcript", "opening", "production"]));
    expect(root.properties.transcript.items.properties.start_ms.type).toBe("integer");
    expect(root.properties.scenes.items.properties.confidence.type).toBe("number");
  });
});

describe("videoFactsPrompt", () => {
  it("names the duration, the version and the limits", () => {
    const prompt = videoFactsPrompt(DURATION);
    expect(prompt).toContain(`v${String(VIDEO_FACTS_VERSION)}`);
    expect(prompt).toContain(`${String(DURATION)} ms`);
    expect(prompt).toContain(`max ${String(FACTS_LIMITS.transcript.items)}`);
  });
});
