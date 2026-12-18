import { AnthropicAdapter, anthropicJsonSchema, parseCustomHeaders } from "./anthropic";
import { LlmConfigError, LlmProviderError } from "../errors";
import { createLlmGateway } from "../gateway";
import { InMemoryLlmLedger } from "../memory-ledger";
import { answerSchema, capturingLogger, TEST_CONFIG } from "../test-support";

import type { LlmGatewayConfig } from "../config";
import type { FetchLike, ProviderCallParams } from "../types";

const TOKEN = "lutech-gateway-token-0123456789";
const USER = "phuphi-lutech-user";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(reply: { status?: number; body?: unknown; reject?: Error }): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url, headers, body: JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Seen["body"] });
    if (reply.reject !== undefined) return Promise.reject(reply.reject);
    return Promise.resolve(new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 }));
  };
  return { fetch: fetchImpl, seen };
}

const OK_BODY = {
  content: [
    { type: "thinking", thinking: "..." },
    { type: "text", text: '{"verdict":"scale","score":3}' },
  ],
  stop_reason: "end_turn",
  usage: { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 100 },
};

const PARAMS: ProviderCallParams = {
  model: "claude-sonnet-5-5",
  temperature: 0.1,
  effort: "low",
  maxTokens: 1024,
  input: { system: "sys", user: "hello", images: [{ mimeType: "image/png", dataBase64: "QUJD" }] },
  schemaName: "answer",
  jsonSchema: {
    type: "object",
    properties: { score: { type: "number", minimum: 0, maximum: 5 }, tags: { type: "array", minItems: 2 } },
  },
};

function adapter(fetchImpl: FetchLike): AnthropicAdapter {
  return new AnthropicAdapter({
    authToken: TOKEN,
    baseUrl: "https://gateway.example.test/",
    customHeaders: { "X-Lutech-User": USER },
    fetch: fetchImpl,
  });
}

describe("parseCustomHeaders", () => {
  it("reads Name: Value lines, skipping blank lines", () => {
    expect(parseCustomHeaders("X-Lutech-User: abc\n\nX-Team:  growth \r\n")).toEqual({
      "X-Lutech-User": "abc",
      "X-Team": "growth",
    });
    expect(parseCustomHeaders(undefined)).toEqual({});
  });

  it.each([
    ["no colon", "X-Lutech-User abc"],
    ["empty value", "X-Lutech-User:"],
    ["bad name", "X Lutech: abc"],
    ["reserved Authorization", "Authorization: Bearer other"],
    ["reserved Host", "host: example.com"],
    ["duplicate", "X-A: 1\nx-a: 2"],
  ])("refuses %s without echoing the value", (_name, text) => {
    const error = (() => {
      try {
        parseCustomHeaders(text);
        return null;
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(LlmConfigError);
    expect((error as Error).message).not.toContain("Bearer other");
  });
});

describe("anthropicJsonSchema", () => {
  it("closes every object and drops the keywords structured outputs refuse", () => {
    expect(anthropicJsonSchema(PARAMS.jsonSchema)).toEqual({
      type: "object",
      additionalProperties: false,
      properties: { score: { type: "number" }, tags: { type: "array" } },
    });
  });

  it("keeps a property literally named like a keyword", () => {
    const schema = { type: "object", properties: { maximum: { type: "string" } } };
    expect(anthropicJsonSchema(schema)).toEqual({
      type: "object",
      additionalProperties: false,
      properties: { maximum: { type: "string" } },
    });
  });
});

describe("AnthropicAdapter", () => {
  it("posts to {base}/v1/messages with Bearer, custom headers, version, effort and no temperature", async () => {
    const fake = fakeFetch({ body: OK_BODY });
    const result = await adapter(fake.fetch).call(PARAMS);

    expect(result).toEqual({ text: '{"verdict":"scale","score":3}', inputTokens: 1000, outputTokens: 120 });
    const call = fake.seen[0];
    expect(call?.url).toBe("https://gateway.example.test/v1/messages");
    expect(call?.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      "X-Lutech-User": USER,
      "anthropic-version": "2026-10-21",
    });
    expect(call?.body).toMatchObject({
      model: "claude-sonnet-5-5",
      max_tokens: 1024,
      system: "sys",
      output_config: { effort: "low", format: { type: "json_schema" } },
    });
    for (const key of ["temperature", "top_p", "top_k"]) expect(call?.body).not.toHaveProperty(key);
    expect(JSON.stringify(call?.body.messages)).toContain(
      '{"type":"image","source":{"type":"base64","media_type":"image/png","data":"QUJD"}}',
    );
  });

  it("leaves effort out when none is set", async () => {
    const fake = fakeFetch({ body: OK_BODY });
    const { model, maxTokens, input, schemaName, jsonSchema } = PARAMS;
    await adapter(fake.fetch).call({ model, maxTokens, input, schemaName, jsonSchema });
    expect(fake.seen[0]?.body.output_config).not.toHaveProperty("effort");
  });

  it.each([
    ["max_tokens", "OUTPUT_TRUNCATED"],
    ["refusal", "OUTPUT_REFUSED"],
  ])("stop_reason %s -> %s, keeping the billed tokens", async (stopReason, reason) => {
    const fake = fakeFetch({ body: { ...OK_BODY, stop_reason: stopReason } });
    const error = await adapter(fake.fetch)
      .call(PARAMS)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect(error).toMatchObject({ reason, inputTokens: 1000, outputTokens: 120 });
  });

  it("maps 401 to AUTH_REJECTED and a network error to NETWORK without the token in the message", async () => {
    const denied = await adapter(fakeFetch({ status: 401, body: { error: TOKEN } }).fetch)
      .call(PARAMS)
      .catch((caught: unknown) => caught);
    expect(denied).toMatchObject({ reason: "AUTH_REJECTED", httpStatus: 401 });
    const offline = await adapter(fakeFetch({ reject: new Error(`connect refused ${TOKEN}`) }).fetch)
      .call(PARAMS)
      .catch((caught: unknown) => caught);
    expect(offline).toMatchObject({ reason: "NETWORK" });
    expect(String(denied) + String(offline)).not.toContain(TOKEN);
  });

  it("answers RESPONSE_INVALID when there is no text block", async () => {
    const fake = fakeFetch({ body: { ...OK_BODY, content: [{ type: "thinking" }] } });
    await expect(adapter(fake.fetch).call(PARAMS)).rejects.toMatchObject({ reason: "RESPONSE_INVALID" });
  });
});

describe("gateway with anthropic", () => {
  const config: LlmGatewayConfig = {
    ...TEST_CONFIG,
    purposes: {
      ...TEST_CONFIG.purposes,
      EVALUATION_EXPLAIN: {
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        effort: "medium",
        temperature: 0.1,
        maxTokens: 2048,
        promptVersion: "eval-explain-v1",
      },
    },
    pricing: {
      ...TEST_CONFIG.pricing,
      "anthropic:claude-sonnet-5-5": { inputUsdPerMillionTokens: "2", outputUsdPerMillionTokens: "10" },
    },
  };

  it("routes the purpose to Claude, prices the run and keeps token and header values out of the log", async () => {
    const ledger = new InMemoryLlmLedger(() => new Date("2026-12-19T03:00:00.000Z"));
    ledger.setDailyLimit("EVALUATION_EXPLAIN", "5");
    const logger = capturingLogger();
    const fake = fakeFetch({ status: 503, body: { message: `${TOKEN} ${USER}` } });
    const gateway = createLlmGateway({
      config,
      apiKeys: { gemini: "gemini-key-0123456789", openai: "openai-key-0123456789" },
      anthropic: {
        baseUrl: "https://gateway.example.test",
        authToken: TOKEN,
        customHeaders: { "X-Lutech-User": USER },
      },
      runs: ledger,
      budgets: ledger,
      fetch: fake.fetch,
      logger,
    });
    const request = { purpose: "EVALUATION_EXPLAIN", input: { user: "u" }, schema: answerSchema } as const;
    await expect(gateway.generate(request)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(ledger.runs[0]).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5" });
    expect(fake.seen[0]?.body).toMatchObject({ output_config: { effort: "medium" } });
    expect(fake.seen[0]?.body).not.toHaveProperty("temperature");
    expect(logger.lines.join("\n")).not.toContain(TOKEN);
  });

  it("refuses effort on a purpose with no anthropic model", () => {
    const bad: LlmGatewayConfig = {
      ...TEST_CONFIG,
      purposes: { ...TEST_CONFIG.purposes, INSIGHT_DRAFT: { ...TEST_CONFIG.purposes.INSIGHT_DRAFT, effort: "low" } },
    };
    const ledger = new InMemoryLlmLedger(() => new Date());
    expect(() =>
      createLlmGateway({ config: bad, apiKeys: { gemini: "k", openai: "k" }, runs: ledger, budgets: ledger }),
    ).toThrow(/effort/);
  });
});
