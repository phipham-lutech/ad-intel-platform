import { z } from "zod";

import { LlmProviderError } from "../errors";
import { LLM_DEFAULT_TIMEOUT_MS, postJson } from "../http";

import type { FetchLike, LlmProviderAdapter, ProviderCallParams, ProviderCallResult } from "../types";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiAdapterOptions {
  readonly apiKey: string;
  readonly fetch?: FetchLike;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

const responseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
    })
    .optional(),
});

export class GeminiAdapter implements LlmProviderAdapter {
  readonly provider = "gemini" as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: GeminiAdapterOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.baseUrl = options.baseUrl ?? GEMINI_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? LLM_DEFAULT_TIMEOUT_MS;
  }

  async call(params: ProviderCallParams): Promise<ProviderCallResult> {
    const parts: unknown[] = [{ text: params.input.user }];
    for (const image of params.input.images ?? []) {
      parts.push({ inlineData: { mimeType: image.mimeType, data: image.dataBase64 } });
    }
    for (const video of params.input.videos ?? []) {
      parts.push({ inlineData: { mimeType: video.mimeType, data: video.dataBase64 } });
    }
    const body = {
      ...(params.input.system === undefined ? {} : { systemInstruction: { parts: [{ text: params.input.system }] } }),
      contents: [{ role: "user", parts }],
      generationConfig: {
        ...(params.temperature === undefined ? {} : { temperature: params.temperature }),
        maxOutputTokens: params.maxTokens,
        responseMimeType: "application/json",
        responseJsonSchema: params.jsonSchema,
      },
    };
    // Key đi bằng header, không bao giờ nằm trong URL (URL hay lọt vào log và message lỗi mạng).
    const raw = await postJson(
      this.fetchImpl,
      `${this.baseUrl}/models/${encodeURIComponent(params.model)}:generateContent`,
      { "x-goog-api-key": this.apiKey },
      body,
      this.timeoutMs,
    );
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) throw new LlmProviderError("RESPONSE_INVALID");
    const usage = parsed.data.usageMetadata;
    const inputTokens = usage?.promptTokenCount ?? 0;
    // Token "thinking" được tính tiền như token ra.
    const outputTokens = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    const candidate = parsed.data.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).map((part) => part.text ?? "").join("");
    if (candidate?.finishReason === "MAX_TOKENS") {
      throw new LlmProviderError("OUTPUT_TRUNCATED", undefined, inputTokens, outputTokens);
    }
    if (text === "") throw new LlmProviderError("RESPONSE_INVALID", undefined, inputTokens, outputTokens);
    return { text, inputTokens, outputTokens };
  }
}
