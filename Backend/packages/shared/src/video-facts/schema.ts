import { z } from "zod";

// Contract enrichment-creatives.v2, `video_facts` (docs/specs/2026-12-19-ads-management-video-facts-contract.md §3).
// Ads Management writes neutral, timestamped observations of a video; ad-intel turns them into Attributes.

export const VIDEO_FACTS_STATUSES = ["ready", "pending", "failed", "not_video"] as const;
export type VideoFactsStatus = (typeof VIDEO_FACTS_STATUSES)[number];

export const VIDEO_FACTS_ERRORS = [
  "source_unavailable",
  "not_permitted",
  "too_long",
  "unsupported_codec",
  "model_error",
  "timeout",
] as const;

export const ATTRIBUTE_BASES = ["video_facts", "thumbnail", "text"] as const;
export type AttributeBasis = (typeof ATTRIBUTE_BASES)[number];

const ms = z.number().int().min(0);
const text = (max: number) => z.string().min(1).max(max);
const confidence = z.number().min(0).max(1);
const span = { start_ms: ms, end_ms: ms };

const flag = z.object({ value: z.boolean(), evidence_ms: ms.nullable() });

export const videoFactsSchema = z
  .object({
    facts_version: z.number().int().positive(),
    analyzed_at: z.iso.datetime({ offset: true }),
    model: z.object({ provider: text(64), model: text(128) }),
    input: z.object({
      kind: z.enum(["proxy", "original"]),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      fps: z.number().positive(),
      duration_ms: z.number().int().positive(),
      has_audio: z.boolean(),
      bytes: z.number().int().positive(),
    }),
    language: text(35).nullable(),
    audio: z.object({
      has_speech: z.boolean(),
      has_voiceover: z.boolean(),
      has_music: z.boolean(),
      sfx_notable: z.boolean(),
    }),
    transcript: z
      .array(z.object({ ...span, speaker: z.enum(["voiceover", "on_screen", "unknown"]), text: text(500) }))
      .max(200),
    on_screen_text: z
      .array(
        z.object({
          ...span,
          text: text(300),
          role: z.enum(["headline", "subtitle", "button", "price", "rating", "logo", "other"]),
        }),
      )
      .max(100),
    scenes: z
      .array(
        z.object({
          ...span,
          description: text(300),
          shot: z.enum(["close_up", "medium", "wide", "screen_capture", "text_card", "animation"]),
          setting: text(64).nullable(),
          people_count: z.number().int().min(0),
          confidence,
        }),
      )
      .max(60),
    edit: z.object({
      cut_count: z.number().int().min(0),
      cuts_per_10s: z.number().min(0),
      first_cut_ms: ms.nullable(),
      scene_threshold: z.number().positive().max(1),
    }),
    opening: z.object({
      window_ms: z.number().int().positive(),
      description: text(300),
      first_frame: z.enum(["face", "text", "product", "gameplay", "action", "animation", "other"]),
      first_speech_ms: ms.nullable(),
      first_text_ms: ms.nullable(),
      hook_moment_ms: ms.nullable(),
      hook_moment_description: text(200).nullable(),
    }),
    cta_moments: z
      .array(z.object({ start_ms: ms, channel: z.enum(["voice", "text", "button", "end_card"]), text: text(200) }))
      .max(20),
    characters: z
      .array(
        z.object({
          label: text(64),
          role: z.enum(["lead", "support", "background"]),
          apparent_age_band: z.enum(["child", "teen", "adult", "elder"]).nullable(),
          is_human: z.boolean(),
          description: text(200),
          screen_time_ms: ms,
          first_seen_ms: ms,
          confidence,
        }),
      )
      .max(10),
    proof_signals: z
      .array(
        z.object({
          start_ms: ms,
          type: z.enum(["rating", "download_count", "award", "creator", "testimonial", "press", "other"]),
          text: text(200),
        }),
      )
      .max(20),
    production: z.object({
      is_live_action: flag,
      is_animation: flag,
      is_gameplay_capture: flag,
      is_screen_recording: flag,
      is_ugc_style: flag,
      is_slideshow: flag,
      is_film_footage: flag,
    }),
  })
  .superRefine((facts, ctx) => {
    const duration = facts.input.duration_ms;
    const late = (at: number | null, path: (string | number)[]) => {
      if (at !== null && at > duration) {
        ctx.addIssue({ code: "custom", path, message: `${String(at)} ms is after the end of the video` });
      }
    };
    facts.transcript.forEach((item, i) => {
      late(item.end_ms, ["transcript", i, "end_ms"]);
    });
    facts.on_screen_text.forEach((item, i) => {
      late(item.end_ms, ["on_screen_text", i, "end_ms"]);
    });
    facts.scenes.forEach((item, i) => {
      late(item.end_ms, ["scenes", i, "end_ms"]);
    });
    facts.cta_moments.forEach((item, i) => {
      late(item.start_ms, ["cta_moments", i, "start_ms"]);
    });
    late(facts.opening.hook_moment_ms, ["opening", "hook_moment_ms"]);
  });

export type VideoFacts = z.output<typeof videoFactsSchema>;

export interface AttributeEvidence {
  at_ms: number | null;
  quote: string;
}
