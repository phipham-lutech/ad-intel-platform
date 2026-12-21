import { z } from "zod";

import {
  AGE_BANDS,
  CHARACTER_ROLES,
  CTA_CHANNELS,
  FACTS_LIMITS,
  FIRST_FRAMES,
  OPENING_WINDOW_MS,
  PRODUCTION_FLAGS,
  PROOF_TYPES,
  SHOTS,
  SPEAKERS,
  TEXT_ROLES,
  type ProductionFlag,
} from "./constants";

import type { LlmOutputSchema } from "@adintel/llm-gateway";
import type { VideoFacts } from "@adintel/shared";

// What the model describes: every field of the facts except the parts we measure or write ourselves.
export type ModelVideoFacts = Omit<VideoFacts, "facts_version" | "analyzed_at" | "model" | "input" | "edit">;

export class VideoFactsShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoFactsShapeError";
  }
}

// Two layers, on purpose different. Kinds and enum values are strict: `shot: "extreme_close"` or `text: 42` breaks the
// contract and throws. Lengths and bounds are clamped: models overshoot a text limit by a few characters or put a last
// timestamp a few ms past the end, and clipping keeps a paid answer without changing its meaning.
const ms = z.number().meta({ type: "integer" });
const num = z.number();
const nullableMs = ms.nullable().optional().default(null);
const nullableStr = z.string().nullable().optional().default(null);
const list = <T extends z.ZodType>(item: T) => z.array(item).optional().default([]);
const flag = z.object({ value: z.boolean(), evidence_ms: nullableMs });

const rawSchema = z.object({
  language: nullableStr,
  audio: z.object({
    has_speech: z.boolean(),
    has_voiceover: z.boolean(),
    has_music: z.boolean(),
    sfx_notable: z.boolean(),
  }),
  transcript: list(z.object({ start_ms: ms, end_ms: ms, speaker: z.enum(SPEAKERS), text: z.string() })),
  on_screen_text: list(z.object({ start_ms: ms, end_ms: ms, text: z.string(), role: z.enum(TEXT_ROLES) })),
  scenes: list(
    z.object({
      start_ms: ms,
      end_ms: ms,
      description: z.string(),
      shot: z.enum(SHOTS),
      setting: nullableStr,
      people_count: ms,
      confidence: num,
    }),
  ),
  opening: z.object({
    description: z.string(),
    first_frame: z.enum(FIRST_FRAMES),
    first_speech_ms: nullableMs,
    first_text_ms: nullableMs,
    hook_moment_ms: nullableMs,
    hook_moment_description: nullableStr,
  }),
  cta_moments: list(z.object({ start_ms: ms, channel: z.enum(CTA_CHANNELS), text: z.string() })),
  characters: list(
    z.object({
      label: z.string(),
      role: z.enum(CHARACTER_ROLES),
      apparent_age_band: z.enum(AGE_BANDS).nullable().optional().default(null),
      is_human: z.boolean(),
      description: z.string(),
      screen_time_ms: ms,
      first_seen_ms: ms,
      confidence: num,
    }),
  ),
  proof_signals: list(z.object({ start_ms: ms, type: z.enum(PROOF_TYPES), text: z.string() })),
  production: z.object({
    is_live_action: flag,
    is_animation: flag,
    is_gameplay_capture: flag,
    is_screen_recording: flag,
    is_ugc_style: flag,
    is_slideshow: flag,
    is_film_footage: flag,
  }),
});

type Raw = z.infer<typeof rawSchema>;

// Gemini refuses a schema with size bounds ("constraint that has too many states for serving", measured on the
// ads-management pipeline), so the schema sent to the model carries types, enums and required keys only. The limits
// live in the prompt ("max N") and in the clamping below.
const DROPPED_KEYS = new Set([
  "$schema",
  "$id",
  "default",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "pattern",
  "format",
]);

function loosen(node: unknown, isPropertyMap = false): unknown {
  if (Array.isArray(node)) return node.map((item) => loosen(item));
  if (typeof node !== "object" || node === null) return node;
  const entries = Object.entries(node)
    .filter(([key]) => isPropertyMap || !DROPPED_KEYS.has(key))
    .map(([key, value]) => [key, loosen(value, !isPropertyMap && key === "properties")] as const);
  const result: { properties?: unknown } = Object.fromEntries(entries);
  const properties = result.properties;
  if (!isPropertyMap && typeof properties === "object" && properties !== null) {
    return { ...result, required: Object.keys(properties) };
  }
  return result;
}

const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

// Collapses whitespace, then cuts to the limit. An empty string becomes null.
function clip(value: string | null, max: number): string | null {
  if (value === null) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

function languageOf(raw: string | null): string | null {
  const tag = raw?.trim();
  return tag !== undefined && tag.length <= FACTS_LIMITS.language && LANGUAGE_TAG.test(tag) ? tag : null;
}

function timing(durationMs: number) {
  const at = (value: number): number => Math.min(Math.max(Math.round(value), 0), durationMs);
  const maybe = (value: number | null): number | null => (value === null ? null : at(value));
  const span = (start: number, end: number) => {
    const from = at(start);
    return { start_ms: from, end_ms: Math.max(from, at(end)) };
  };
  return { at, maybe, span };
}

const unit = (value: number): number => Math.min(Math.max(value, 0), 1);
const count = (value: number): number => Math.max(0, Math.round(value));
const keep = <T>(items: readonly (T | null)[], max: number): T[] =>
  items.filter((item): item is T => item !== null).slice(0, max);

function productionOf(raw: Raw["production"], maybe: (value: number | null) => number | null) {
  const read = (name: ProductionFlag) => {
    const item = raw[name];
    return { value: item.value, evidence_ms: item.value ? maybe(item.evidence_ms) : null };
  };
  const [liveAction, animation, gameplay, screen, ugc, slideshow, film] = PRODUCTION_FLAGS.map(read);
  const missing = { value: false, evidence_ms: null };
  return {
    is_live_action: liveAction ?? missing,
    is_animation: animation ?? missing,
    is_gameplay_capture: gameplay ?? missing,
    is_screen_recording: screen ?? missing,
    is_ugc_style: ugc ?? missing,
    is_slideshow: slideshow ?? missing,
    is_film_footage: film ?? missing,
  };
}

function described(raw: Raw, durationMs: number): ModelVideoFacts {
  const t = timing(durationMs);
  const L = FACTS_LIMITS;
  const opening = raw.opening;
  const hookMoment = t.maybe(opening.hook_moment_ms);
  const hookDescription = clip(opening.hook_moment_description, L.hookDescription);
  return {
    language: languageOf(raw.language),
    audio: raw.audio,
    transcript: keep(
      raw.transcript.map((item) => {
        const words = clip(item.text, L.transcript.text);
        return words === null ? null : { ...t.span(item.start_ms, item.end_ms), speaker: item.speaker, text: words };
      }),
      L.transcript.items,
    ),
    on_screen_text: keep(
      raw.on_screen_text.map((item) => {
        const words = clip(item.text, L.onScreenText.text);
        return words === null ? null : { ...t.span(item.start_ms, item.end_ms), text: words, role: item.role };
      }),
      L.onScreenText.items,
    ),
    scenes: keep(
      raw.scenes.map((item) => {
        const description = clip(item.description, L.scenes.text);
        if (description === null) return null;
        return {
          ...t.span(item.start_ms, item.end_ms),
          description,
          shot: item.shot,
          setting: clip(item.setting, L.setting),
          people_count: count(item.people_count),
          confidence: unit(item.confidence),
        };
      }),
      L.scenes.items,
    ),
    opening: {
      window_ms: OPENING_WINDOW_MS,
      description: clip(opening.description, L.openingDescription) ?? "",
      first_frame: opening.first_frame,
      first_speech_ms: t.maybe(opening.first_speech_ms),
      first_text_ms: t.maybe(opening.first_text_ms),
      hook_moment_ms: hookMoment,
      hook_moment_description: hookMoment === null ? null : hookDescription,
    },
    cta_moments: keep(
      raw.cta_moments.map((item) => {
        const words = clip(item.text, L.ctaMoments.text);
        return words === null ? null : { start_ms: t.at(item.start_ms), channel: item.channel, text: words };
      }),
      L.ctaMoments.items,
    ),
    characters: keep(
      raw.characters.map((item) => {
        const label = clip(item.label, L.label);
        const description = clip(item.description, L.characters.text);
        if (label === null || description === null) return null;
        return {
          label,
          role: item.role,
          apparent_age_band: item.apparent_age_band,
          is_human: item.is_human,
          description,
          screen_time_ms: t.at(item.screen_time_ms),
          first_seen_ms: t.at(item.first_seen_ms),
          confidence: unit(item.confidence),
        };
      }),
      L.characters.items,
    ),
    proof_signals: keep(
      raw.proof_signals.map((item) => {
        const words = clip(item.text, L.proofSignals.text);
        return words === null ? null : { start_ms: t.at(item.start_ms), type: item.type, text: words };
      }),
      L.proofSignals.items,
    ),
    production: productionOf(raw.production, t.maybe),
  };
}

// The model's JSON answer to the described part of the facts, clamped to the video duration. A wrong shape throws a
// VideoFactsShapeError naming the path only: the text of the video (transcript) never goes into an error or a log.
export function toModelVideoFacts(value: unknown, durationMs: number): ModelVideoFacts {
  const parsed = rawSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined ? "" : `${issue.path.join(".")}: ${issue.code}`;
    throw new VideoFactsShapeError(`video facts answer has the wrong shape (${where})`);
  }
  return described(parsed.data, durationMs);
}

export function videoFactsOutputSchema(durationMs: number): LlmOutputSchema<ModelVideoFacts> {
  return {
    name: "video_facts",
    jsonSchema: loosen(z.toJSONSchema(rawSchema, { target: "draft-2020-12", io: "input" })) as Record<string, unknown>,
    parse: (value) => toModelVideoFacts(value, durationMs),
  };
}
