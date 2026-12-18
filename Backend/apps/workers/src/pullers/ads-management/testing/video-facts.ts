import { videoFactsSchema, type VideoFacts } from "@adintel/shared";

import type { EnrichmentCreative } from "../client";
import type { VideoFactsFields } from "../feed";

const flag = (value: boolean, at: number | null = null) => ({ value, evidence_ms: value ? (at ?? 0) : null });

// The 30 second example of the contract (§7), shortened.
export function videoFacts(overrides: Partial<VideoFacts> = {}): VideoFacts {
  return videoFactsSchema.parse({
    facts_version: 1,
    analyzed_at: "2026-12-19T03:10:00Z",
    model: { provider: "gemini", model: "gemini-2.5-flash" },
    input: { kind: "proxy", width: 480, height: 854, fps: 30, duration_ms: 30040, has_audio: true, bytes: 1830000 },
    language: "en",
    audio: { has_speech: true, has_voiceover: false, has_music: true, sfx_notable: true },
    transcript: [
      { start_ms: 600, end_ms: 2100, speaker: "on_screen", text: "You will never touch my daughter again." },
    ],
    on_screen_text: [{ start_ms: 27000, end_ms: 30040, text: "Watch now", role: "button" }],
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
    edit: { cut_count: 14, cuts_per_10s: 4.66, first_cut_ms: 2400, scene_threshold: 0.3 },
    opening: {
      window_ms: 3000,
      description: "Office argument; a slap at 0.4s with a loud sound effect, then a threat",
      first_frame: "action",
      first_speech_ms: 600,
      first_text_ms: null,
      hook_moment_ms: 400,
      hook_moment_description: "Sudden slap between two men",
    },
    cta_moments: [{ start_ms: 27000, channel: "end_card", text: "Watch now" }],
    characters: [],
    proof_signals: [],
    production: {
      is_live_action: flag(true),
      is_animation: flag(false),
      is_gameplay_capture: flag(false),
      is_screen_recording: flag(false),
      is_ugc_style: flag(false),
      is_slideshow: flag(false),
      is_film_footage: flag(true),
    },
    ...overrides,
  });
}

// A v1 fixture item turned into a v2 item with the given facts fields.
export function withFacts(item: EnrichmentCreative, fields: Partial<VideoFactsFields>): EnrichmentCreative {
  return { ...item, video_facts_status: "pending", video_facts_error: null, video_facts: null, ...fields };
}

export function readyFacts(item: EnrichmentCreative, facts: VideoFacts = videoFacts()): EnrichmentCreative {
  return withFacts(item, { video_facts_status: "ready", video_facts: facts });
}
