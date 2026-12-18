import {
  DefaultLlmGateway,
  InMemoryLlmLedger,
  LlmProviderError,
  type LlmGatewayConfig,
  type LlmProviderAdapter,
  type ProviderCallParams,
  type ProviderCallResult,
} from "@adintel/llm-gateway";

import type { AiAttributeCandidate, ThumbnailFetcher, VideoFactsRef } from "../types";

export const FAKE_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "explain-v1",
    },
    INSIGHT_DRAFT: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "insight-v1",
    },
    CREATIVE_ATTRIBUTES: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "attrs-v3",
    },
  },
  pricing: { "gemini:fake-model": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" } },
};

// Each call costs 100000 input tokens = 0.03 USD with the prices above.
export const COST_PER_CALL_USD = "0.030000";

export interface ScriptedAttribute {
  attribute: string;
  value: string;
  confidence: number;
  evidence?: { at_ms: number | null; quote: string }[];
}

export type ScriptedAnswer = { attributes: ScriptedAttribute[]; summary_vi?: string | null } | "http500";

export class ScriptedProvider implements LlmProviderAdapter {
  readonly provider = "gemini" as const;
  readonly calls: ProviderCallParams[] = [];
  answer: ScriptedAnswer = { attributes: [] };

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.calls.push(params);
    if (this.answer === "http500") return Promise.reject(new LlmProviderError("HTTP_5XX", 503));
    const attributes = this.answer.attributes.map((item) => ({ evidence: [], ...item }));
    const text = JSON.stringify({ summary_vi: null, ...this.answer, attributes });
    return Promise.resolve({ text, inputTokens: 100_000, outputTokens: 0 });
  }
}

export interface GatewayRig {
  gateway: DefaultLlmGateway;
  provider: ScriptedProvider;
  ledger: InMemoryLlmLedger;
}

export function gatewayRig(dailyLimitUsd: string | null): GatewayRig {
  const provider = new ScriptedProvider();
  const ledger = new InMemoryLlmLedger();
  if (dailyLimitUsd !== null) ledger.setDailyLimit("CREATIVE_ATTRIBUTES", dailyLimitUsd);
  const gateway = new DefaultLlmGateway({ config: FAKE_CONFIG, adapters: [provider], runs: ledger, budgets: ledger });
  return { gateway, provider, ledger };
}

export const okThumbnail: ThumbnailFetcher = () => Promise.resolve({ mimeType: "image/png", dataBase64: "AAAA" });

export function candidate(id: string, overrides: Partial<AiAttributeCandidate> = {}): AiAttributeCandidate {
  return {
    creativeId: id,
    displayName: `ad-${id}`,
    mediaKind: "image",
    spendUsd: "250.000000",
    isLabelCandidate: false,
    thumbnailUrl: `https://cdn.example/${id}.png`,
    wanted: ["format", "hook_type", "hook_seconds"],
    videoFacts: null,
    enrichment: null,
    ...overrides,
  };
}

// The contract example (docs/specs/2026-12-19-ads-management-video-facts-contract.md §7): a 30 s drama ad with a slap
// at 0.4 s, 4.66 cuts per 10 s and a "Watch now" end card.
export const VIDEO_FACTS = {
  facts_version: 1,
  analyzed_at: "2026-12-19T03:10:00Z",
  model: { provider: "gemini", model: "gemini-2.5-flash" },
  input: { kind: "proxy", width: 480, height: 854, fps: 30, duration_ms: 30040, has_audio: true, bytes: 1830000 },
  language: "en",
  audio: { has_speech: true, has_voiceover: false, has_music: true, sfx_notable: true },
  transcript: [{ start_ms: 600, end_ms: 2100, speaker: "on_screen", text: "You will never touch my daughter again." }],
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
    is_live_action: { value: true, evidence_ms: 0 },
    is_animation: { value: false, evidence_ms: null },
    is_gameplay_capture: { value: false, evidence_ms: null },
    is_screen_recording: { value: false, evidence_ms: null },
    is_ugc_style: { value: false, evidence_ms: null },
    is_slideshow: { value: false, evidence_ms: null },
    is_film_footage: { value: true, evidence_ms: 0 },
  },
};

export function videoFactsRef(externalRef = "1234567890123456", facts: unknown = VIDEO_FACTS): VideoFactsRef {
  return { platformCode: "meta", externalRef, facts };
}
