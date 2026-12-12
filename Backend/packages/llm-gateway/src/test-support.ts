import { z } from "zod";

import { zodOutputSchema } from "./zod-schema";

import type { LlmGatewayConfig } from "./config";
import type { FetchLike, LlmLogger } from "./types";

export const GEMINI_KEY = "AIzaSyTEST-gemini-key-0123456789";
export const OPENAI_KEY = "sk-proj-TEST-openai-key-0123456789";

export const TEST_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      fallback: { provider: "openai", model: "gpt-4.1-mini" },
      temperature: 0.1,
      maxTokens: 2048,
      promptVersion: "eval-explain-v1",
    },
    INSIGHT_DRAFT: {
      provider: "openai",
      model: "gpt-4.1-mini",
      fallback: { provider: "gemini", model: "gemini-2.5-flash" },
      temperature: 0.2,
      maxTokens: 1024,
      promptVersion: "insight-v1",
    },
    CREATIVE_ATTRIBUTES: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "attrs-v1",
    },
  },
  pricing: {
    "gemini:gemini-2.5-flash": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" },
    "openai:gpt-4.1-mini": { inputUsdPerMillionTokens: "0.40", outputUsdPerMillionTokens: "1.60" },
  },
};

export const answerSchema = zodOutputSchema("answer", z.object({ verdict: z.string(), score: z.number() }));

export interface RecordedCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

export type ProviderBehavior =
  "ok" | "http500" | "http429" | "http401" | "network" | "not_json" | "bad_schema" | "truncated";

export interface FakeProviders {
  readonly fetch: FetchLike;
  readonly calls: RecordedCall[];
  readonly behavior: { gemini: ProviderBehavior; openai: ProviderBehavior };
}

const OK_TEXT = JSON.stringify({ verdict: "scale", score: 3 });

function geminiBody(behavior: ProviderBehavior): unknown {
  const text = behavior === "not_json" ? "no json here" : behavior === "bad_schema" ? '{"verdict":1}' : OK_TEXT;
  return {
    candidates: [{ content: { parts: [{ text }] }, finishReason: behavior === "truncated" ? "MAX_TOKENS" : "STOP" }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 50 },
  };
}

function openAiBody(behavior: ProviderBehavior): unknown {
  const content = behavior === "not_json" ? "no json here" : behavior === "bad_schema" ? '{"verdict":1}' : OK_TEXT;
  return {
    choices: [{ message: { content }, finish_reason: behavior === "truncated" ? "length" : "stop" }],
    usage: { prompt_tokens: 2000, completion_tokens: 100 },
  };
}

export function fakeProviders(initial: Partial<FakeProviders["behavior"]> = {}): FakeProviders {
  const calls: RecordedCall[] = [];
  const behavior = { gemini: "ok" as ProviderBehavior, openai: "ok" as ProviderBehavior, ...initial };
  const fetchImpl: FetchLike = (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
    calls.push({ url, headers, body });
    const which = url.includes("generativelanguage") ? "gemini" : "openai";
    const mode = behavior[which];
    if (mode === "network") {
      return Promise.reject(
        new Error(`connect ECONNREFUSED ${url} key=${headers["x-goog-api-key"] ?? headers.Authorization ?? ""}`),
      );
    }
    if (mode === "http500") return Promise.resolve(new Response(`upstream said key ${GEMINI_KEY}`, { status: 503 }));
    if (mode === "http429") return Promise.resolve(new Response("slow down", { status: 429 }));
    if (mode === "http401") return Promise.resolve(new Response("bad key", { status: 401 }));
    const payload = which === "gemini" ? geminiBody(mode) : openAiBody(mode);
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  };
  return { fetch: fetchImpl, calls, behavior };
}

export interface CapturedLogger extends LlmLogger {
  readonly lines: string[];
}

export function capturingLogger(): CapturedLogger {
  const lines: string[] = [];
  return {
    lines,
    info: (message) => lines.push(`info ${message}`),
    warn: (message) => lines.push(`warn ${message}`),
  };
}
