import { resolveAttributeValue } from "@adintel/shared";

import type { AiAttributeWrite } from "./types";
import type { AttributeCatalog, AttributeEvidence, CreativeAttribute, VideoFacts } from "@adintel/shared";

// pace_bucket from edit.cuts_per_10s, which Ads Management measures with ffmpeg scene detection on the 480p proxy
// (contract §3.8). Under 2 cuts per 10 s is slow, over 4 is fast, anything in between (both ends included) is medium.
export const PACE_SLOW_BELOW_CUTS_PER_10S = 2;
export const PACE_FAST_ABOVE_CUTS_PER_10S = 4;

export type PaceBucket = "slow" | "medium" | "fast";

export function paceBucketOf(cutsPer10s: number): PaceBucket {
  if (cutsPer10s < PACE_SLOW_BELOW_CUTS_PER_10S) return "slow";
  return cutsPer10s > PACE_FAST_ABOVE_CUTS_PER_10S ? "fast" : "medium";
}

export interface MeasuredValue {
  value: string;
  evidence: AttributeEvidence[];
}

export function cutsLine(facts: VideoFacts): string {
  return `${String(facts.edit.cut_count)} cuts, ${String(facts.edit.cuts_per_10s)} cuts per 10 s`;
}

function hookLine(facts: VideoFacts): string | null {
  const at = facts.opening.hook_moment_ms;
  if (at === null) return null;
  return `hook moment at ${String(at)} ms: ${facts.opening.hook_moment_description ?? "not described"}`;
}

// Measured, not interpreted: the pace comes from ffmpeg, the hook moment from the opening facts. Each points back to
// the line of the rendered facts it was read from; the pace spans the whole video, so it has no moment.
export function measuredPace(facts: VideoFacts): MeasuredValue {
  return {
    value: paceBucketOf(facts.edit.cuts_per_10s),
    evidence: [{ at_ms: null, quote: cutsLine(facts) }],
  };
}

export function measuredHookSeconds(facts: VideoFacts): MeasuredValue | null {
  const at = facts.opening.hook_moment_ms;
  const line = hookLine(facts);
  if (at === null || line === null) return null;
  return { value: String(Math.round(at / 1000)), evidence: [{ at_ms: at, quote: line }] };
}

// Never asked of the model when video facts exist: either measured below, or (no hook moment in the facts) left empty.
export const MEASURED_ATTRIBUTES: ReadonlySet<CreativeAttribute> = new Set<CreativeAttribute>([
  "pace_bucket",
  "hook_seconds",
]);

const MEASURED_CONFIDENCE = "1.000";

// The measured values of the wanted Attributes, kept only when the value is in the active catalog (hook_seconds is
// numeric and always is). Confidence 1: they are measurements, not guesses.
export function measuredRows(
  facts: VideoFacts,
  wanted: readonly CreativeAttribute[],
  catalog: AttributeCatalog,
): AiAttributeWrite[] {
  const rows: AiAttributeWrite[] = [];
  const push = (attribute: CreativeAttribute, measured: MeasuredValue | null): void => {
    if (measured === null || !wanted.includes(attribute)) return;
    const resolved = resolveAttributeValue(attribute, measured.value, catalog);
    if (!resolved.ok) return;
    rows.push({
      attribute,
      value: resolved.value,
      confidence: MEASURED_CONFIDENCE,
      basis: "video_facts",
      evidence: measured.evidence,
    });
  };
  push("pace_bucket", measuredPace(facts));
  push("hook_seconds", measuredHookSeconds(facts));
  return rows;
}

function quoted(text: string): string {
  return `"${text.replace(/\s+/g, " ").trim()}"`;
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function span(start: number, end: number): string {
  return `@${String(start)}-${String(end)} ms`;
}

const PRODUCTION_LABELS: Record<keyof VideoFacts["production"], string> = {
  is_live_action: "live action",
  is_animation: "animation",
  is_gameplay_capture: "gameplay capture",
  is_screen_recording: "screen recording",
  is_ugc_style: "UGC style",
  is_slideshow: "slideshow",
  is_film_footage: "film footage",
};

// A compact, line per fact rendering of the video facts, every line stamped with its moment in ms from the start of
// the video. The model quotes these lines as evidence, and the quotes are checked against this exact text.
export function renderVideoFacts(facts: VideoFacts): string {
  const { input, audio, opening, edit } = facts;
  const firstCut = edit.first_cut_ms === null ? "none" : `${String(edit.first_cut_ms)} ms`;
  const lines = [
    `Video: ${String(input.duration_ms)} ms long, ${String(input.width)}x${String(input.height)}, ` +
      `language ${facts.language ?? "unknown"}`,
    `Audio: speech ${yesNo(audio.has_speech)}, voiceover ${yesNo(audio.has_voiceover)}, ` +
      `music ${yesNo(audio.has_music)}, notable sound effects ${yesNo(audio.sfx_notable)}`,
    `Edit (measured): ${cutsLine(facts)}, first cut at ${firstCut}`,
    `Opening (0-${String(opening.window_ms)} ms), first frame ${opening.first_frame}: ${opening.description}`,
  ];
  const hook = hookLine(facts);
  if (hook !== null) lines.push(`@${String(opening.hook_moment_ms ?? 0)} ms ${hook}`);
  const production = (Object.keys(PRODUCTION_LABELS) as (keyof VideoFacts["production"])[])
    .filter((key) => facts.production[key].value)
    .map((key) => `${PRODUCTION_LABELS[key]} from ${String(facts.production[key].evidence_ms ?? 0)} ms`);
  lines.push(`Production: ${production.length === 0 ? "none flagged" : production.join(", ")}`);
  for (const scene of facts.scenes) {
    lines.push(
      `${span(scene.start_ms, scene.end_ms)} scene (${scene.shot}, ${scene.setting ?? "unknown setting"}, ` +
        `${String(scene.people_count)} people): ${scene.description}`,
    );
  }
  for (const part of facts.transcript) {
    lines.push(`${span(part.start_ms, part.end_ms)} speech (${part.speaker}): ${quoted(part.text)}`);
  }
  for (const text of facts.on_screen_text) {
    lines.push(`${span(text.start_ms, text.end_ms)} on-screen text (${text.role}): ${quoted(text.text)}`);
  }
  for (const cta of facts.cta_moments) {
    lines.push(`@${String(cta.start_ms)} ms call to action (${cta.channel}): ${quoted(cta.text)}`);
  }
  for (const character of facts.characters) {
    const age = character.apparent_age_band ?? "unknown age";
    lines.push(
      `@${String(character.first_seen_ms)} ms character ${character.label} (${character.role}, ${age}, ` +
        `${character.is_human ? "human" : "not human"}, on screen ${String(character.screen_time_ms)} ms): ` +
        character.description,
    );
  }
  for (const proof of facts.proof_signals) {
    lines.push(`@${String(proof.start_ms)} ms proof (${proof.type}): ${quoted(proof.text)}`);
  }
  return lines.join("\n");
}

const MAX_QUOTE_LENGTH = 300;
export const MAX_EVIDENCE_ITEMS = 3;

function comparable(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/["“”'‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ModelEvidence {
  at_ms: number | null;
  quote: string;
}

// Keeps the evidence items that hold up against the facts: a moment inside the video and a quote copied from the
// rendered facts (compared without case, quote marks or extra spaces). An empty result means the value has no
// evidence and is dropped by the caller.
export function validEvidence(
  items: readonly ModelEvidence[],
  rendered: string,
  durationMs: number,
): AttributeEvidence[] {
  const haystack = comparable(rendered);
  const kept: AttributeEvidence[] = [];
  for (const item of items) {
    const at = item.at_ms;
    if (at === null || !Number.isInteger(at) || at < 0 || at > durationMs) continue;
    const quote = item.quote.replace(/\s+/g, " ").trim();
    if (quote === "" || quote.length > MAX_QUOTE_LENGTH) continue;
    if (!haystack.includes(comparable(quote))) continue;
    kept.push({ at_ms: at, quote });
    if (kept.length === MAX_EVIDENCE_ITEMS) break;
  }
  return kept;
}

// Thumbnail answers cannot point into a video: the quote says what in the image, the name or the context showed the
// value, and the moment is always null.
export function thumbnailEvidence(items: readonly ModelEvidence[]): AttributeEvidence[] {
  return items
    .map((item) => item.quote.replace(/\s+/g, " ").trim())
    .filter((quote) => quote !== "" && quote.length <= MAX_QUOTE_LENGTH)
    .slice(0, MAX_EVIDENCE_ITEMS)
    .map((quote) => ({ at_ms: null, quote }));
}
