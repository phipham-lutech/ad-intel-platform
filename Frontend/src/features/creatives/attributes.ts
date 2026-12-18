import type { Schemas } from "../../api/client";

export const ATTRIBUTE_NAMES = [
  "format",
  "concept",
  "hook_type",
  "hook_seconds",
  "opening_visual",
  "pace_bucket",
  "cta",
  "aspect_ratio",
  "audience",
  "proof",
  "character",
] as const;

export type AttributeName = (typeof ATTRIBUTE_NAMES)[number];

export const TRUST_CONFIDENCE = 0.9;
export const MAX_VALUE_LENGTH = 64;

export const ATTRIBUTE_SUGGESTIONS: Record<AttributeName, readonly string[]> = {
  format: ["ugc", "motion", "gameplay", "static", "playable", "film", "live_action", "slideshow"],
  concept: [
    "before_after",
    "challenge",
    "tutorial",
    "testimonial",
    "fail_clip",
    "romance",
    "revenge",
    "billionaire",
    "werewolf",
    "rebirth",
    "family_drama",
    "mystery",
    "comedy",
  ],
  hook_type: [
    "question",
    "shock",
    "story",
    "demo",
    "social_proof",
    "cliffhanger",
    "conflict",
    "plot_twist",
    "emotional",
  ],
  hook_seconds: ["1", "2", "3", "5"],
  opening_visual: ["face", "gameplay", "product", "text_card", "animation", "action_scene", "dialogue", "close_up"],
  pace_bucket: ["slow", "medium", "fast"],
  cta: ["install_now", "play_now", "try_free", "learn_more", "watch_now", "read_now", "download"],
  aspect_ratio: ["9x16", "1x1", "4x5", "16x9"],
  audience: [
    "casual",
    "core",
    "women_25_45",
    "seniors",
    "kids_parents",
    "women_18_34",
    "women_35_plus",
    "men_18_34",
    "men_35_plus",
  ],
  proof: ["rating", "downloads", "award", "creator", "none"],
  character: ["female_lead", "male_lead", "couple", "ceo", "villain", "child", "elder", "creature", "gamer", "none"],
};

const SOURCE_PRIORITY: Record<Schemas["AttributeSource"], number> = { manual: 0, enrichment: 1, naming: 2, ai: 3 };

export type ValidationIssue = "number" | "length";

export interface AttributeRow<T extends Schemas["AttributeValue"] = Schemas["AttributeValue"]> {
  name: string;
  current: T | null;
}

const isKnownName = (name: string): boolean => ATTRIBUTE_NAMES.some((known) => known === name);

export const isTrusted = (attribute: Schemas["AttributeValue"]): boolean =>
  attribute.source === "manual" || Number(attribute.confidence) >= TRUST_CONFIDENCE;

export const isKnownAttribute = (name: string): name is AttributeName => isKnownName(name);

const preferred = <T extends Schemas["AttributeValue"]>(left: T, right: T): T =>
  SOURCE_PRIORITY[right.source] < SOURCE_PRIORITY[left.source] ? right : left;

export const buildAttributeRows = <T extends Schemas["AttributeValue"]>(
  attributes: readonly T[],
): AttributeRow<T>[] => {
  const effective = new Map<string, T>();
  for (const attribute of attributes) {
    const existing = effective.get(attribute.attribute);
    effective.set(attribute.attribute, existing === undefined ? attribute : preferred(existing, attribute));
  }
  const known: AttributeRow<T>[] = ATTRIBUTE_NAMES.map((name) => ({ name, current: effective.get(name) ?? null }));
  const extra: AttributeRow<T>[] = [...effective.entries()]
    .filter(([name]) => !isKnownName(name))
    .map(([name, current]) => ({ name, current }));
  return [...known, ...extra];
};

export const validateAttributeValue = (name: string, raw: string): ValidationIssue | null => {
  const text = raw.trim();
  if (text === "") return null;
  if (text.length > MAX_VALUE_LENGTH) return "length";
  if (name === "hook_seconds" && !/^\d+(\.\d+)?$/.test(text)) return "number";
  return null;
};

export const valueSuggestionsFor = (
  name: string,
  attributeLists: readonly (readonly Schemas["AttributeValue"][])[],
): string[] => {
  const values = new Set<string>(isKnownAttribute(name) ? ATTRIBUTE_SUGGESTIONS[name] : []);
  for (const list of attributeLists) {
    for (const attribute of list) if (attribute.attribute === name) values.add(attribute.value);
  }
  return [...values];
};

export const isClearedValue = (row: AttributeRow, draft: string): boolean =>
  row.current !== null && draft.trim() === "";

export const canConfirm = (row: AttributeRow): boolean => row.current !== null && row.current.source !== "manual";

export const buildAttributeUpdate = (
  rows: readonly AttributeRow[],
  drafts: Readonly<Record<string, string>>,
  confirmed: ReadonlySet<string> = new Set(),
): Schemas["AttributeAssignment"][] => {
  const updates: Schemas["AttributeAssignment"][] = [];
  for (const row of rows) {
    const draft = drafts[row.name]?.trim() ?? "";
    if (draft === "") continue;
    const unchanged = draft === row.current?.value;
    if (unchanged && !(confirmed.has(row.name) && canConfirm(row))) continue;
    updates.push({ attribute: row.name, value: draft });
  }
  return updates;
};

// A value read from one thumbnail is stored at confidence 0.5 at most (attrs-v3-thumbnail): shown, never trusted.
export const isThumbnailGuess = (attribute: Schemas["CreativeDetailAttribute"]): boolean =>
  attribute.source === "ai" && attribute.basis === "thumbnail";

// Moment of an evidence item as mm:ss.t, the tenth kept because hooks land within the first second.
export const formatMoment = (atMs: number): string => {
  const tenths = Math.floor(atMs / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(tenths % 10)}`;
};
