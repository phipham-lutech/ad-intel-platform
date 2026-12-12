import { APPS } from "../../../app/mocks/fixtures";
import { ATTRIBUTE_NAMES } from "../attributes";

import type { Schemas } from "../../../api/client";

export interface CreativeRecord {
  id: string;
  displayName: string;
  kind: Schemas["MediaKind"];
  appId: string;
  os: Schemas["Os"];
  label: Schemas["Label"] | null;
  platformOnly: boolean;
  spend: string;
  ipm: string | null;
  hookRate: string | null;
  score: string | null;
  thumbnailUrl: string | null;
  attributes: Schemas["AttributeValue"][];
  media: Schemas["PlatformMedia"][];
  evaluations: Schemas["EvaluationSummary"][];
}

const CONCEPTS = [
  "Fail-Hook",
  "ASMR",
  "Satisfying",
  "UGC-Face",
  "Before-After",
  "Challenge",
  "Tutorial",
  "Testimonial",
];
const PLATFORM_SETS: readonly (readonly string[])[] = [
  ["meta"],
  ["tiktok"],
  ["google"],
  ["meta", "tiktok"],
  ["meta", "google", "tiktok"],
];
const LABEL_CYCLE: readonly (Schemas["Label"] | null)[] = [
  "winner",
  "candidate",
  "learning",
  "fatigued",
  "underperform",
  "candidate",
  "winner",
  "learning",
  null,
  "candidate",
];
const KINDS: readonly Schemas["MediaKind"][] = ["video", "video", "image", "video", "playable"];
const FORMULA_VERSION = "00000000-0000-4000-8000-0000000000f1";
const GATE_IDS = ["g1_days", "g2_spend", "g3_installs", "g4_trust", "g5_stability"] as const;
const SWATCHES = ["#2f5ec4", "#0e9384", "#7a5af8", "#a14a07", "#11743a", "#b42318", "#475467", "#4d8bf3"];

export const uuid = (group: number, n: number): string =>
  `00000000-0000-4000-8000-${String(group).padStart(4, "0")}${String(n).padStart(8, "0")}`;

const thumbnail = (index: number, initials: string): string => {
  const color = SWATCHES[index % SWATCHES.length] ?? "#2f5ec4";
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320" viewBox="0 0 180 320">`,
    `<rect width="180" height="320" fill="${color}"/>`,
    `<text x="90" y="172" font-family="sans-serif" font-size="40" font-weight="600" text-anchor="middle"`,
    ` fill="#ffffff">${initials}</text></svg>`,
  ].join("");
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const metric = (value: string | null): Schemas["Metric"] =>
  value === null ? { pending: true, value: null } : { pending: false, value };

export const toMetric = metric;

const VALUES: Record<string, readonly string[]> = {
  format: ["ugc", "motion", "gameplay", "static", "playable"],
  concept: ["before_after", "challenge", "tutorial", "testimonial", "fail_clip"],
  hook_type: ["question", "shock", "story", "demo", "social_proof"],
  hook_seconds: ["1", "2", "3", "5"],
  opening_visual: ["face", "gameplay", "product", "text_card", "animation"],
  pace_bucket: ["slow", "medium", "fast"],
  cta: ["install_now", "play_now", "try_free", "learn_more"],
  aspect_ratio: ["9x16", "1x1", "4x5"],
  audience: ["casual", "core", "women_25_45", "seniors"],
  proof: ["rating", "downloads", "award", "creator", "none"],
};

const pickValue = (name: string, index: number): string => {
  const options = VALUES[name] ?? ["n_a"];
  return options[(index * 7 + name.length) % options.length] ?? "n_a";
};

const buildAttributes = (index: number): Schemas["AttributeValue"][] => {
  if (index % 7 === 0) return [];
  if (index % 7 === 3) {
    return ATTRIBUTE_NAMES.slice(0, 4).map((name) => ({
      attribute: name,
      value: pickValue(name, index),
      source: "ai",
      confidence: "0.720",
    }));
  }
  return ATTRIBUTE_NAMES.map((name, position) => {
    const source: Schemas["AttributeSource"] = position % 4 === 3 ? "ai" : position % 2 === 0 ? "naming" : "enrichment";
    return {
      attribute: name,
      value: pickValue(name, index),
      source,
      confidence: source === "ai" ? "0.930" : "0.980",
    };
  });
};

const REF_PREFIX: Record<string, string> = { meta: "12021", google: "77310", tiktok: "73820" };

const buildMedia = (index: number, platforms: readonly string[], kind: Schemas["MediaKind"], thumb: string) =>
  platforms.map((platform, position): Schemas["PlatformMedia"] => ({
    id: uuid(2, index * 10 + position),
    ad_account_id: uuid(3, position + 1),
    external_ref: `${REF_PREFIX[platform] ?? "73820"}${String(index * 4 + position).padStart(8, "0")}`,
    kind,
    link_confidence: position === 0 ? "1.000" : (0.97 - position * 0.04).toFixed(3),
    link_source: position === 0 ? "enrichment" : position === 1 ? "phash" : "manual",
    platform,
    thumbnail_url: thumb,
  }));

const buildEvaluations = (
  index: number,
  platforms: readonly string[],
  os: Schemas["Os"],
  label: Schemas["Label"] | null,
  platformOnly: boolean,
  score: string | null,
): Schemas["EvaluationSummary"][] => {
  if (label === null) return [];
  return platforms.map((platform, position) => {
    const failing = (index + position) % 4;
    return {
      id: uuid(4, index * 10 + position),
      cohort_age: "d7",
      data_trust: String(78 + ((index * 3 + position * 5) % 20)),
      eval_date: "2026-12-12",
      formula_version_id: FORMULA_VERSION,
      gates: GATE_IDS.map((gate, gateIndex) => ({
        gate,
        passed: label === "learning" ? gateIndex === 3 : gateIndex !== failing || label === "winner",
        observed: label === "learning" && gateIndex === 2 ? null : String(gateIndex === 0 ? 14 : 900 * (gateIndex + 1)),
        threshold: ["7", "2500", "400", "82", "68"][gateIndex] ?? null,
      })),
      label,
      os,
      peer_size: 12 + position * 6 + (index % 5),
      platform,
      platform_only: platformOnly,
      score: label === "learning" ? null : score === null ? null : (Number(score) - position * 3).toFixed(2),
      score_breakdown: [],
    };
  });
};

const SCORE_BANDS: Record<Schemas["Label"], readonly [number, number]> = {
  winner: [80, 95],
  candidate: [65, 79],
  fatigued: [50, 64],
  underperform: [20, 40],
  learning: [0, 0],
};

const scoreFor = (label: Schemas["Label"] | null, index: number): number => {
  const [low, high] = SCORE_BANDS[label ?? "learning"];
  return low + ((index * 11) % (high - low + 1));
};

const APP_CODES = ["BJ", "SM", "FP"] as const;

const displayNameFor = (index: number, concept: string): string => {
  const app = APP_CODES[index % APP_CODES.length] ?? "XX";
  const version = String((index % 3) + 1);
  const date = `2026-1${String((index % 2) + 1)}-0${String((index % 8) + 1)}`;
  return `${app}_${concept}_v${version}_${date}_${String(index + 1).padStart(2, "0")}`;
};

const buildRecord = (index: number): CreativeRecord => {
  const app = APPS[index % APPS.length] ?? APPS[0];
  const concept = CONCEPTS[index % CONCEPTS.length] ?? "Concept";
  const platforms = PLATFORM_SETS[index % PLATFORM_SETS.length] ?? ["meta"];
  const kind = KINDS[index % KINDS.length] ?? "video";
  const label = LABEL_CYCLE[index % LABEL_CYCLE.length] ?? null;
  const os: Schemas["Os"] = index % 3 === 1 ? "ios" : "android";
  const learning = label === "learning" || label === null;
  const spend = (learning ? 120 + index * 31 : 900 + ((index * 3977) % 38000)).toFixed(4);
  const score = learning ? null : `${String(scoreFor(label, index))}.00`;
  const platformOnly = index % 4 === 2;
  const thumb = thumbnail(index, concept.slice(0, 2).toUpperCase());
  return {
    id: uuid(1, index + 1),
    displayName: displayNameFor(index, concept),
    kind,
    appId: app?.id ?? "",
    os,
    label,
    platformOnly,
    spend,
    ipm: learning && index % 3 === 0 ? null : (0.8 + ((index * 13) % 40) / 10).toFixed(4),
    hookRate: kind === "video" && !learning ? (18 + ((index * 7) % 30)).toFixed(4) : null,
    score,
    thumbnailUrl: thumb,
    attributes: buildAttributes(index),
    media: buildMedia(index, platforms, kind, thumb),
    evaluations: buildEvaluations(index, platforms, os, label, platformOnly, score),
  };
};

export const SEED_SIZE = 30;

export const buildSeed = (): CreativeRecord[] => Array.from({ length: SEED_SIZE }, (_, index) => buildRecord(index));
