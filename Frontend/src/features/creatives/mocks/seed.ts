import { APPS, CAMPAIGNS } from "../../../app/mocks/fixtures";
import { ATTRIBUTE_NAMES } from "../attributes";

import { relativeDay, totalsFor } from "./delivery";

import type { Schemas } from "../../../api/client";
import type { AiAnalysis, CreativeAd, CreativeCampaign } from "../contract";
import type { DeliveryProfile } from "./delivery";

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
  attributes: Schemas["CreativeDetailAttribute"][];
  media: Schemas["PlatformMedia"][];
  evaluations: Schemas["EvaluationSummary"][];
  profile: DeliveryProfile;
  campaigns: CreativeCampaign[];
  ads: CreativeAd[];
  aiAnalysis: AiAnalysis | null;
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
  character: ["female_lead", "male_lead", "couple", "ceo"],
};

const pickValue = (name: string, index: number): string => {
  const options = VALUES[name] ?? ["n_a"];
  return options[(index * 7 + name.length) % options.length] ?? "n_a";
};

type Evidence = Schemas["AttributeEvidence"];

// Facts of the drama video every seeded AI value is read from (see the video facts contract, section 7).
const VIDEO_EVIDENCE: Record<string, Evidence[]> = {
  hook_type: [{ at_ms: 400, quote: "Sudden slap between two men" }],
  hook_seconds: [{ at_ms: 400, quote: "hook moment at 400 ms: Sudden slap between two men" }],
  pace_bucket: [{ at_ms: null, quote: "14 cuts, 4.66 cuts per 10 s" }],
  aspect_ratio: [{ at_ms: 0, quote: "480x854" }],
  cta: [
    { at_ms: 27000, quote: "Watch now" },
    { at_ms: 27000, quote: "on-screen text (button): Watch now" },
  ],
  proof: [{ at_ms: 12500, quote: "4.8★" }],
};

const THUMBNAIL_NOTES: Record<string, string> = {
  format: "Film token in the name and a cinematic still",
  concept: "Man in a suit facing a crying woman",
  hook_type: "Raised hand about to slap",
  hook_seconds: "Name token 1s",
};

const aiValue = (
  name: string,
  index: number,
  basis: "video_facts" | "thumbnail",
): Schemas["CreativeDetailAttribute"] => {
  const note = THUMBNAIL_NOTES[name];
  return {
    attribute: name,
    value: pickValue(name, index),
    source: "ai",
    confidence: basis === "thumbnail" ? "0.500" : "0.930",
    basis,
    evidence:
      basis === "thumbnail"
        ? note === undefined
          ? []
          : [{ at_ms: null, quote: note }]
        : (VIDEO_EVIDENCE[name] ?? [{ at_ms: 1200, quote: "A man in a suit slaps a younger man in an office" }]),
  };
};

const buildAttributes = (index: number): Schemas["CreativeDetailAttribute"][] => {
  if (index % 7 === 0) return [];
  if (index % 7 === 3) return ATTRIBUTE_NAMES.slice(0, 4).map((name) => aiValue(name, index, "thumbnail"));
  return ATTRIBUTE_NAMES.map((name, position) => {
    if (position % 4 === 3) return aiValue(name, index, "video_facts");
    const source: Schemas["AttributeSource"] = position % 2 === 0 ? "naming" : "enrichment";
    return { attribute: name, value: pickValue(name, index), source, confidence: "0.980", basis: null, evidence: null };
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
      opportunity: null,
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

const AI_MODEL = "gemini-2.5-flash";
const PROMPT_VERSION = "creative-attributes@3";

const syncedAt = (index: number): string => {
  const minute = String(15 + (index % 40)).padStart(2, "0");
  return `${relativeDay(-1)}T10:${minute}:00+07:00`;
};

const shareOf = (amount: number, weights: readonly number[], position: number): number => {
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return (amount * (weights[position] ?? 0)) / total;
};

const pickCampaigns = (index: number, appId: string, platforms: readonly string[]): Schemas["CampaignRow"][] => {
  const sameApp = CAMPAIGNS.filter((campaign) => campaign.app_id === appId);
  const matching = sameApp.filter((campaign) => platforms.includes(campaign.platform));
  const pool = matching.length > 0 ? matching : sameApp.length > 0 ? sameApp : CAMPAIGNS;
  const count = Math.min(pool.length, 1 + (index % 3));
  return Array.from({ length: count }, (_, offset) => pool[(index + offset) % pool.length]).filter(
    (campaign): campaign is Schemas["CampaignRow"] => campaign !== undefined,
  );
};

const buildCampaigns = (
  index: number,
  appId: string,
  platforms: readonly string[],
  spend: number,
  impressions: number,
): CreativeCampaign[] => {
  const picked = pickCampaigns(index, appId, platforms);
  const weights = picked.map((_, position) => 1 / (position + 1));
  return picked.map((campaign, position) => ({
    id: campaign.id,
    name: campaign.name,
    platform: campaign.platform,
    app_id: campaign.app_id ?? appId,
    app_name: campaign.app_name,
    os: campaign.os,
    status: (index + position) % 5 === 4 ? "paused" : "active",
    spend: shareOf(spend, weights, position).toFixed(4),
    impressions: toMetric(Math.round(shareOf(impressions, weights, position)).toFixed(0)),
  }));
};

const buildAds = (index: number, name: string, campaigns: readonly CreativeCampaign[]): CreativeAd[] =>
  campaigns
    .flatMap((campaign, position) => {
      const count = 1 + ((index + position) % 3);
      const weights = Array.from({ length: count }, (_, ad) => 1 / (ad + 1.5));
      return weights.map((_, ad): CreativeAd => ({
        id: uuid(5, index * 100 + position * 10 + ad),
        external_id: `1202${String(index * 977 + position * 131 + ad * 17).padStart(14, "0")}`,
        name: `${name}_${campaign.os}_ad${String(ad + 1)}`,
        status: ad === count - 1 && count > 1 ? "paused" : campaign.status,
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        spend: shareOf(Number(campaign.spend), weights, ad).toFixed(4),
      }));
    })
    .sort((left, right) => Number(right.spend) - Number(left.spend));

const buildAiAnalysis = (
  index: number,
  attributes: readonly Schemas["CreativeDetailAttribute"][],
): AiAnalysis | null => {
  const ai = attributes.filter((item) => item.source === "ai");
  if (ai.length === 0) return null;
  const discarded = index % 7 === 3 ? 2 : 0;
  const valueOf = (name: string, fallback: string): string =>
    attributes.find((item) => item.attribute === name)?.value ?? fallback;
  const summary = [
    `Opens on ${valueOf("opening_visual", "gameplay")} in the first seconds,`,
    `${valueOf("pace_bucket", "medium")} pace, ends on a ${valueOf("cta", "play_now")} CTA.`,
  ].join(" ");
  const scores = ai.map((item) => [item.attribute, { value: item.value, confidence: item.confidence }] as const);
  return {
    model: AI_MODEL,
    analyzed_at: `${relativeDay(2 + (index % 5))}T03:${String(10 + (index % 45)).padStart(2, "0")}:00+07:00`,
    summary: index % 7 === 3 ? null : summary,
    raw: {
      status: "analyzed",
      prompt_version: PROMPT_VERSION,
      applied_count: ai.length,
      queued_count: index % 3,
      discarded_count: discarded,
      attributes: Object.fromEntries(scores),
    },
  };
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
  const hookRate = kind === "video" && !learning ? (18 + ((index * 7) % 30)).toFixed(4) : null;
  const lastOffset = index % 4 === 3 ? 6 + (index % 9) : index % 3;
  const profile: DeliveryProfile = {
    seed: index * 7 + 3,
    spend: Number(spend),
    firstDelivery: relativeDay(lastOffset + 8 + ((index * 5) % 21)),
    lastDelivery: relativeDay(lastOffset),
    hookRatio: kind === "video" ? (18 + ((index * 7) % 30)) / 100 : null,
    hasCohort: index % 5 === 0,
    syncedAt: syncedAt(index),
  };
  const attributes = buildAttributes(index);
  const name = displayNameFor(index, concept);
  const impressions = Number(totalsFor(profile).impressions.value ?? 0);
  const campaigns = buildCampaigns(index, app?.id ?? "", platforms, Number(spend), impressions);
  return {
    id: uuid(1, index + 1),
    displayName: name,
    kind,
    appId: app?.id ?? "",
    os,
    label,
    platformOnly,
    spend,
    ipm: learning && index % 3 === 0 ? null : (0.8 + ((index * 13) % 40) / 10).toFixed(4),
    hookRate,
    score,
    thumbnailUrl: thumb,
    attributes,
    media: buildMedia(index, platforms, kind, thumb),
    evaluations: buildEvaluations(index, platforms, os, label, platformOnly, score),
    profile,
    campaigns,
    ads: buildAds(index, name, campaigns),
    aiAnalysis: buildAiAnalysis(index, attributes),
  };
};

export const SEED_SIZE = 30;

export const buildSeed = (): CreativeRecord[] => Array.from({ length: SEED_SIZE }, (_, index) => buildRecord(index));
