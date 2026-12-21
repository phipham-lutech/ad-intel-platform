import { FACTS_LIMITS, OPENING_WINDOW_MS, VIDEO_FACTS_VERSION } from "./constants";

// The prompt of VIDEO_FACTS_VERSION. Changing any word here means bumping that number. The model does not measure
// the editing pace (`edit`): ffmpeg does, on the same 480p file, and so are the input figures.
export function videoFactsPrompt(durationMs: number): string {
  return [
    `Facts prompt v${String(VIDEO_FACTS_VERSION)}. You are given one advertising video with its audio track.`,
    `The video lasts ${String(durationMs)} ms.`,
    "Describe ONLY what is visible or audible. Do not evaluate, do not guess.",
    "Return exactly one JSON object matching the response schema. Rules:",
    "- All times are integer milliseconds from the start of the video, never beyond the video duration.",
    "- `text` fields keep the ORIGINAL language and wording: do not translate, do not summarise.",
    "- `description` fields are short English sentences describing actions and settings, without judgement",
    '  (write "a woman slaps a man in an office", never "a strong emotional hook").',
    "- When unsure, use null or an empty array instead of guessing.",
    "- Never name real people. Ages are apparent age bands only.",
    "- language: BCP 47 tag of the main spoken language (vi, en, es-MX…), null when nobody speaks.",
    `- transcript: speech segments (max ${String(FACTS_LIMITS.transcript.items)}); speaker is "voiceover" (off-screen`,
    '  voice), "on_screen" (a visible person speaks) or "unknown".',
    `- on_screen_text: text shown on screen (max ${String(FACTS_LIMITS.onScreenText.items)}); subtitles that repeat`,
    '  speech are still listed with role "subtitle".',
    `- scenes: consecutive scenes in time order (max ${String(FACTS_LIMITS.scenes.items)}) with shot type, short`,
    "  setting (office, bedroom, street, game_ui…), number of visible people and your confidence 0..1.",
    `- opening: what the viewer sees and hears in the first ${String(OPENING_WINDOW_MS)} ms; first_frame is what the`,
    "  very first frame mainly shows; hook_moment_ms is the FIRST moment of conflict, question, shock or reveal that",
    "  makes a viewer keep watching (null when there is none).",
    `- cta_moments: calls to action (max ${String(FACTS_LIMITS.ctaMoments.items)}) with the original sentence.`,
    `- characters: up to ${String(FACTS_LIMITS.characters.items)}, labelled within this video (woman_1, man_in_suit);`,
    "  is_human is false for creatures, monsters and non-human cartoon characters.",
    `- proof_signals: trust signals (max ${String(FACTS_LIMITS.proofSignals.items)}) with the original text`,
    "  (4.8★, 10M+).",
    "- production: each flag with evidence_ms (a timestamp proving it, null when the flag is false).",
  ].join("\n");
}
