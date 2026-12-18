import { videoFactsSchema } from "./schema";

const EXAMPLE = {
  facts_version: 1,
  analyzed_at: "2026-12-19T03:10:00Z",
  model: {
    provider: "gemini",
    model: "gemini-2.5-flash",
  },
  input: {
    kind: "proxy",
    width: 480,
    height: 854,
    fps: 30,
    duration_ms: 30040,
    has_audio: true,
    bytes: 1830000,
  },
  language: "en",
  audio: {
    has_speech: true,
    has_voiceover: false,
    has_music: true,
    sfx_notable: true,
  },
  transcript: [
    {
      start_ms: 600,
      end_ms: 2100,
      speaker: "on_screen",
      text: "You will never touch my daughter again.",
    },
  ],
  on_screen_text: [
    {
      start_ms: 27000,
      end_ms: 30040,
      text: "Watch now",
      role: "button",
    },
  ],
  scenes: [
    {
      start_ms: 0,
      end_ms: 2400,
      description: "A man in a suit slaps a younger man in an office",
      shot: "medium",
      setting: "office",
      people_count: 3,
      confidence: 0.9,
    },
  ],
  edit: {
    cut_count: 14,
    cuts_per_10s: 4.66,
    first_cut_ms: 2400,
    scene_threshold: 0.3,
  },
  opening: {
    window_ms: 3000,
    description: "Office argument; a slap at 0.4s with a loud sound effect, then a threat",
    first_frame: "action",
    first_speech_ms: 600,
    first_text_ms: null,
    hook_moment_ms: 400,
    hook_moment_description: "Sudden slap between two men",
  },
  cta_moments: [
    {
      start_ms: 27000,
      channel: "end_card",
      text: "Watch now",
    },
  ],
  characters: [
    {
      label: "man_in_suit",
      role: "lead",
      apparent_age_band: "adult",
      is_human: true,
      description: "Older man in a grey suit, angry",
      screen_time_ms: 18000,
      first_seen_ms: 0,
      confidence: 0.85,
    },
  ],
  proof_signals: [],
  production: {
    is_live_action: {
      value: true,
      evidence_ms: 0,
    },
    is_animation: {
      value: false,
      evidence_ms: null,
    },
    is_gameplay_capture: {
      value: false,
      evidence_ms: null,
    },
    is_screen_recording: {
      value: false,
      evidence_ms: null,
    },
    is_ugc_style: {
      value: false,
      evidence_ms: null,
    },
    is_slideshow: {
      value: false,
      evidence_ms: null,
    },
    is_film_footage: {
      value: true,
      evidence_ms: 0,
    },
  },
};

describe("videoFactsSchema", () => {
  it("accepts the example of the contract", () => {
    expect(videoFactsSchema.safeParse(EXAMPLE).success).toBe(true);
  });

  it("rejects a moment after the end of the video", () => {
    const late = { ...EXAMPLE, opening: { ...EXAMPLE.opening, hook_moment_ms: 40_000 } };
    const result = videoFactsSchema.safeParse(late);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["opening", "hook_moment_ms"]);
  });

  it("rejects a catalog-free field outside its enum", () => {
    expect(
      videoFactsSchema.safeParse({ ...EXAMPLE, cta_moments: [{ start_ms: 1, channel: "popup", text: "Go" }] }).success,
    ).toBe(false);
  });
});
