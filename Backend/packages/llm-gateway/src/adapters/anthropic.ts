import { z } from "zod";

import { LlmConfigError, LlmProviderError } from "../errors";
import { LLM_DEFAULT_TIMEOUT_MS, postJson } from "../http";

import type { FetchLike, LlmProviderAdapter, ProviderCallParams, ProviderCallResult } from "../types";

export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";
// From this version on the API refuses temperature, top_p and top_k with a 400, so they are never sent.
export const ANTHROPIC_API_VERSION = "2026-10-21";

// Headers the adapter sets itself or that only the transport may set; a custom header never replaces them.
const RESERVED_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "anthropic-version",
  "content-type",
  "content-length",
  "accept",
  "host",
  "connection",
  "transfer-encoding",
]);
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
const MAX_HEADER_VALUE_LENGTH = 4096;
const MAX_CUSTOM_HEADERS = 20;

// The structured-output grammar does not enforce these, and some of them make the request fail; the gateway checks the
// answer against the full zod schema anyway.
const UNSUPPORTED_SCHEMA_KEYWORDS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "maxItems",
  "minProperties",
  "maxProperties",
]);

// Tabs are allowed inside a header value; every other control character could split or smuggle a header.
function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if ((code < 0x20 && code !== 0x09) || code === 0x7f) return true;
  }
  return false;
}

// ANTHROPIC_CUSTOM_HEADERS format: one "Name: Value" per line. Errors name the line, never the value.
export function parseCustomHeaders(text: string | undefined): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  const lines = (text ?? "").split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === "") continue;
    const colon = line.indexOf(":");
    const name = colon <= 0 ? "" : line.slice(0, colon).trim();
    const value = colon <= 0 ? "" : line.slice(colon + 1).trim();
    const where = `custom_headers dòng ${String(index + 1)}`;
    if (!HEADER_NAME.test(name)) throw new LlmConfigError(`${where}: tên header không hợp lệ (dạng "Name: Value").`);
    if (RESERVED_HEADERS.has(name.toLowerCase())) throw new LlmConfigError(`${where}: không được đặt header ${name}.`);
    if (value === "" || value.length > MAX_HEADER_VALUE_LENGTH || hasControlChar(value)) {
      throw new LlmConfigError(`${where}: giá trị header không hợp lệ.`);
    }
    if (Object.keys(headers).some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      throw new LlmConfigError(`${where}: header ${name} bị lặp.`);
    }
    headers[name] = value;
  }
  if (Object.keys(headers).length > MAX_CUSTOM_HEADERS) throw new LlmConfigError("custom_headers có quá nhiều dòng.");
  return headers;
}

export function anthropicHeaders(
  authToken: string,
  customHeaders: Readonly<Record<string, string>>,
  apiVersion: string = ANTHROPIC_API_VERSION,
): Record<string, string> {
  return { ...customHeaders, Authorization: `Bearer ${authToken}`, "anthropic-version": apiVersion };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Structured outputs need additionalProperties: false on every object and refuse a few validation keywords.
export function anthropicJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(anthropicJsonSchema);
  if (!isRecord(schema)) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) continue;
    if (key === "minItems" && typeof value === "number" && value > 1) continue;
    out[key] = key === "properties" && isRecord(value) ? mapValues(value) : anthropicJsonSchema(value);
  }
  const isObject = out.type === "object" || (Array.isArray(out.type) && out.type.includes("object"));
  if (isObject && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

function mapValues(properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(properties).map(([name, value]) => [name, anthropicJsonSchema(value)]));
}

export interface AnthropicAdapterOptions {
  readonly authToken: string;
  readonly baseUrl?: string;
  readonly customHeaders?: Readonly<Record<string, string>>;
  readonly apiVersion?: string;
  readonly fetch?: FetchLike;
  readonly timeoutMs?: number;
}

const responseSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  stop_reason: z.string().nullable().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().nullable().optional(),
      cache_read_input_tokens: z.number().nullable().optional(),
    })
    .optional(),
});

export class AnthropicAdapter implements LlmProviderAdapter {
  readonly provider = "anthropic" as const;
  private readonly headers: Readonly<Record<string, string>>;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: AnthropicAdapterOptions) {
    this.headers = anthropicHeaders(options.authToken, options.customHeaders ?? {}, options.apiVersion);
    this.fetchImpl = options.fetch ?? fetch;
    this.baseUrl = (options.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? LLM_DEFAULT_TIMEOUT_MS;
  }

  async call(params: ProviderCallParams): Promise<ProviderCallResult> {
    // Messages takes no video. Not a key problem, so the gateway moves on to the next target without a
    // cooldown; HTTP_4XX keeps the reason inside the llm_key_attempts check.
    if ((params.input.videos ?? []).length > 0) throw new LlmProviderError("HTTP_4XX", 400);
    const content: unknown[] = [];
    for (const image of params.input.images ?? []) {
      content.push({ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.dataBase64 } });
    }
    content.push({ type: "text", text: params.input.user });
    // No temperature, top_p or top_k: the API version sent refuses them on every model.
    const body = {
      model: params.model,
      max_tokens: params.maxTokens,
      ...(params.input.system === undefined ? {} : { system: params.input.system }),
      messages: [{ role: "user", content }],
      output_config: {
        ...(params.effort === undefined ? {} : { effort: params.effort }),
        format: { type: "json_schema", schema: anthropicJsonSchema(params.jsonSchema) },
      },
    };
    const raw = await postJson(this.fetchImpl, `${this.baseUrl}/v1/messages`, this.headers, body, this.timeoutMs);
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) throw new LlmProviderError("RESPONSE_INVALID");
    const usage = parsed.data.usage;
    const inputTokens =
      (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
    // Thinking tokens are part of output_tokens and billed as output.
    const outputTokens = usage?.output_tokens ?? 0;
    const stopReason = parsed.data.stop_reason;
    if (stopReason === "max_tokens") {
      throw new LlmProviderError("OUTPUT_TRUNCATED", undefined, inputTokens, outputTokens);
    }
    if (stopReason === "refusal") throw new LlmProviderError("OUTPUT_REFUSED", undefined, inputTokens, outputTokens);
    const text = (parsed.data.content ?? [])
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("");
    if (text === "") throw new LlmProviderError("RESPONSE_INVALID", undefined, inputTokens, outputTokens);
    return { text, inputTokens, outputTokens };
  }
}
