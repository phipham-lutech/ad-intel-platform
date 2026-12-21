// Bump VIDEO_FACTS_VERSION whenever the prompt text, the model schema or the clamping rules change: stored facts and
// any cache keyed by it must not mix outputs of two prompts.
export const VIDEO_FACTS_VERSION = 1;

// A longer video is not analyzed: cost and the accuracy of the timestamps both get worse.
export const VIDEO_FACTS_MAX_DURATION_MS = 180_000;

// ffmpeg select='gt(scene,X)' threshold used to count cuts; stored in facts so versions stay comparable.
export const SCENE_THRESHOLD = 0.3;

export const OPENING_WINDOW_MS = 3_000;

// Mirrors packages/shared video-facts schema (the contract the Attribute job reads).
export const FACTS_LIMITS = {
  transcript: { items: 200, text: 500 },
  onScreenText: { items: 100, text: 300 },
  scenes: { items: 60, text: 300 },
  ctaMoments: { items: 20, text: 200 },
  characters: { items: 10, text: 200 },
  proofSignals: { items: 20, text: 200 },
  openingDescription: 300,
  hookDescription: 200,
  setting: 64,
  label: 64,
  language: 35,
} as const;

export const SPEAKERS = ["voiceover", "on_screen", "unknown"] as const;
export const TEXT_ROLES = ["headline", "subtitle", "button", "price", "rating", "logo", "other"] as const;
export const SHOTS = ["close_up", "medium", "wide", "screen_capture", "text_card", "animation"] as const;
export const FIRST_FRAMES = ["face", "text", "product", "gameplay", "action", "animation", "other"] as const;
export const CTA_CHANNELS = ["voice", "text", "button", "end_card"] as const;
export const CHARACTER_ROLES = ["lead", "support", "background"] as const;
export const AGE_BANDS = ["child", "teen", "adult", "elder"] as const;
export const PROOF_TYPES = ["rating", "download_count", "award", "creator", "testimonial", "press", "other"] as const;
export const PRODUCTION_FLAGS = [
  "is_live_action",
  "is_animation",
  "is_gameplay_capture",
  "is_screen_recording",
  "is_ugc_style",
  "is_slideshow",
  "is_film_footage",
] as const;
export type ProductionFlag = (typeof PRODUCTION_FLAGS)[number];
