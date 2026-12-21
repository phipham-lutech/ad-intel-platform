import { z } from "zod";

import { LlmProviderError } from "../errors";
import { LLM_DEFAULT_TIMEOUT_MS, postJson } from "../http";

import type { FetchLike, LlmProviderAdapter, ProviderCallParams, ProviderCallResult } from "../types";

export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export interface OpenAiAdapterOptions {
  readonly apiKey: string;
  readonly fetch?: FetchLike;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional(), refusal: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .optional(),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional(),
});

export class OpenAiAdapter implements LlmProviderAdapter {
  readonly provider = "openai" as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: OpenAiAdapterOptions) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.baseUrl = options.baseUrl ?? OPENAI_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? LLM_DEFAULT_TIMEOUT_MS;
  }

  async call(params: ProviderCallParams): Promise<ProviderCallResult> {
    // Chat completions takes no video. Not a key problem, so the gateway moves on to the next target without a
    // cooldown; HTTP_4XX keeps the reason inside the llm_key_attempts check.
    if ((params.input.videos ?? []).length > 0) throw new LlmProviderError("HTTP_4XX", 400);
    const userContent: unknown[] = [{ type: "text", text: params.input.user }];
    for (const image of params.input.images ?? []) {
      userContent.push({ type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.dataBase64}` } });
    }
    const messages: unknown[] = [];
    if (params.input.system !== undefined) messages.push({ role: "system", content: params.input.system });
    messages.push({ role: "user", content: userContent });
    const body = {
      model: params.model,
      messages,
      ...(params.temperature === undefined ? {} : { temperature: params.temperature }),
      max_completion_tokens: params.maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: params.schemaName, schema: params.jsonSchema, strict: false },
      },
    };
    const raw = await postJson(
      this.fetchImpl,
      `${this.baseUrl}/chat/completions`,
      { Authorization: `Bearer ${this.apiKey}` },
      body,
      this.timeoutMs,
    );
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) throw new LlmProviderError("RESPONSE_INVALID");
    const inputTokens = parsed.data.usage?.prompt_tokens ?? 0;
    const outputTokens = parsed.data.usage?.completion_tokens ?? 0;
    const choice = parsed.data.choices?.[0];
    if (choice?.finish_reason === "length") {
      throw new LlmProviderError("OUTPUT_TRUNCATED", undefined, inputTokens, outputTokens);
    }
    const text = choice?.message.content ?? "";
    if (text === "") throw new LlmProviderError("RESPONSE_INVALID", undefined, inputTokens, outputTokens);
    return { text, inputTokens, outputTokens };
  }
}
