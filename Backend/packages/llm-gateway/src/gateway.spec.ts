import { LlmBudgetExceededError, LlmUnavailableError } from "./errors";
import { createLlmGateway, estimateInputTokens } from "./gateway";
import { InMemoryLlmLedger } from "./memory-ledger";
import { GEMINI_KEY, OPENAI_KEY, TEST_CONFIG, answerSchema, capturingLogger, fakeProviders } from "./test-support";

import type { FakeProviders } from "./test-support";

const NOW = new Date("2026-12-14T05:30:00.000Z");

function build(providers: FakeProviders, overrides: { limit?: string | null } = {}) {
  const ledger = new InMemoryLlmLedger(() => NOW);
  const limit = overrides.limit === undefined ? "10" : overrides.limit;
  if (limit !== null) {
    ledger.setDailyLimit("EVALUATION_EXPLAIN", limit);
    ledger.setDailyLimit("INSIGHT_DRAFT", limit);
    ledger.setDailyLimit("CREATIVE_ATTRIBUTES", limit);
  }
  const logger = capturingLogger();
  const gateway = createLlmGateway({
    config: TEST_CONFIG,
    apiKeys: { gemini: GEMINI_KEY, openai: OPENAI_KEY },
    runs: ledger,
    budgets: ledger,
    fetch: providers.fetch,
    logger,
    now: () => NOW,
  });
  return { gateway, ledger, logger };
}

const request = {
  purpose: "EVALUATION_EXPLAIN",
  input: { system: "sys", user: "hello" },
  schema: answerSchema,
  evidencePackHash: "abc123",
} as const;

describe("LlmGateway.generate", () => {
  it("gọi provider chính, parse JSON, ghi một dòng ai_runs với token và cost", async () => {
    const providers = fakeProviders();
    const { gateway, ledger } = build(providers);
    const result = await gateway.generate(request);
    expect(result.output).toEqual({ verdict: "scale", score: 3 });
    expect(result.usage).toMatchObject({
      provider: "gemini",
      model: "gemini-2.5-flash",
      promptVersion: "eval-explain-v1",
      inputTokens: 1000,
      outputTokens: 250,
      attempts: 1,
      runId: "run-1",
      // 1000 * 0.30 / 1e6 + 250 * 2.50 / 1e6
      costUsd: "0.000925",
    });
    expect(ledger.runs).toHaveLength(1);
    expect(ledger.runs[0]).toMatchObject({ purpose: "EVALUATION_EXPLAIN", evidencePackHash: "abc123", attempts: 1 });
  });

  it("gửi temperature thấp, JSON mode và schema tới Gemini; key nằm ở header, không ở URL", async () => {
    const providers = fakeProviders();
    await build(providers).gateway.generate(request);
    const call = providers.calls[0];
    expect(call?.url).not.toContain(GEMINI_KEY);
    expect(call?.headers["x-goog-api-key"]).toBe(GEMINI_KEY);
    const generationConfig = call?.body.generationConfig as Record<string, unknown>;
    expect(generationConfig).toMatchObject({
      temperature: 0.1,
      maxOutputTokens: 2048,
      responseMimeType: "application/json",
    });
    expect(generationConfig.responseJsonSchema).toMatchObject({ type: "object" });
  });

  it("gửi json_schema tới OpenAI với Bearer key", async () => {
    const providers = fakeProviders();
    await build(providers).gateway.generate({ ...request, purpose: "INSIGHT_DRAFT" });
    const call = providers.calls[0];
    expect(call?.url).toContain("api.openai.com");
    expect(call?.headers.Authorization).toBe(`Bearer ${OPENAI_KEY}`);
    expect(call?.body).toMatchObject({
      temperature: 0.2,
      max_completion_tokens: 1024,
      response_format: { type: "json_schema", json_schema: { name: "answer" } },
    });
  });

  it("gửi ảnh kèm theo cho cả hai provider", async () => {
    const providers = fakeProviders();
    const input = { user: "u", images: [{ mimeType: "image/png", dataBase64: "QUJD" }] };
    const { gateway } = build(providers);
    await gateway.generate({ ...request, purpose: "CREATIVE_ATTRIBUTES", input });
    await gateway.generate({ ...request, purpose: "INSIGHT_DRAFT", input });
    expect(JSON.stringify(providers.calls[0]?.body)).toContain('"inlineData":{"mimeType":"image/png","data":"QUJD"}');
    expect(JSON.stringify(providers.calls[1]?.body)).toContain("data:image/png;base64,QUJD");
  });

  it("gửi video cho Gemini; OpenAI từ chối video trước khi gọi mạng nên gateway chuyển sang fallback", async () => {
    const providers = fakeProviders();
    const input = { user: "u", videos: [{ mimeType: "video/mp4", dataBase64: "VklE" }] };
    const { gateway, ledger } = build(providers);
    const result = await gateway.generate({ ...request, purpose: "INSIGHT_DRAFT", input });
    expect(result.usage).toMatchObject({ provider: "gemini", attempts: 2 });
    expect(ledger.runs.map((run) => [run.provider, run.costUsd])).toEqual([
      ["openai", "0.000000"],
      ["gemini", expect.any(String)],
    ]);
    expect(providers.calls).toHaveLength(1);
    expect(JSON.stringify(providers.calls[0]?.body)).toContain('"inlineData":{"mimeType":"video/mp4","data":"VklE"}');
  });

  it("provider chính lỗi 5xx -> fallback, ai_runs ghi cả hai attempt", async () => {
    const providers = fakeProviders({ gemini: "http500" });
    const { gateway, ledger } = build(providers);
    const result = await gateway.generate(request);
    expect(result.usage).toMatchObject({ provider: "openai", model: "gpt-4.1-mini", attempts: 2, runId: "run-2" });
    expect(ledger.runs.map((run) => [run.provider, run.attempts, run.costUsd])).toEqual([
      ["gemini", 1, "0.000000"],
      ["openai", 2, "0.000960"],
    ]);
    expect(providers.calls).toHaveLength(2);
  });

  it.each(["http429", "http401", "network", "not_json", "bad_schema", "truncated"] as const)(
    "provider chính lỗi %s -> chuyển sang fallback",
    async (mode) => {
      const providers = fakeProviders({ gemini: mode });
      const { gateway, ledger } = build(providers);
      const result = await gateway.generate(request);
      expect(result.usage.provider).toBe("openai");
      expect(ledger.runs).toHaveLength(2);
    },
  );

  it("lần thử lỗi nhưng đã tốn token vẫn bị tính tiền và tính vào ngân sách", async () => {
    const providers = fakeProviders({ gemini: "bad_schema" });
    const { gateway, ledger } = build(providers);
    await gateway.generate(request);
    expect(ledger.runs[0]).toMatchObject({
      provider: "gemini",
      inputTokens: 1000,
      outputTokens: 250,
      costUsd: "0.000925",
    });
  });

  it("cả hai provider lỗi -> AI_UNAVAILABLE, ghi đủ hai attempt, message không lộ key", async () => {
    const providers = fakeProviders({ gemini: "network", openai: "http500" });
    const { gateway, ledger, logger } = build(providers);
    const error = await gateway.generate(request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect((error as LlmUnavailableError).code).toBe("AI_UNAVAILABLE");
    expect((error as LlmUnavailableError).failures.map((failure) => failure.reason)).toEqual(["NETWORK", "HTTP_5XX"]);
    expect(ledger.runs).toHaveLength(2);
    const everything = JSON.stringify([String(error), (error as Error).message, logger.lines]);
    expect(everything).not.toContain(GEMINI_KEY);
    expect(everything).not.toContain(OPENAI_KEY);
  });

  it("purpose không có fallback: lỗi là kết thúc sau một attempt", async () => {
    const providers = fakeProviders({ gemini: "http500" });
    const { gateway, ledger } = build(providers);
    await expect(gateway.generate({ ...request, purpose: "CREATIVE_ATTRIBUTES" })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
    expect(ledger.runs).toHaveLength(1);
  });

  it("hết ngân sách -> AI_BUDGET_EXCEEDED và không gọi provider", async () => {
    const providers = fakeProviders();
    const { gateway, ledger } = build(providers, { limit: "0.001" });
    await gateway.generate(request);
    await gateway.generate(request);
    expect(ledger.runs).toHaveLength(2);
    const before = providers.calls.length;
    const error = await gateway.generate(request).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmBudgetExceededError);
    expect((error as LlmBudgetExceededError).code).toBe("AI_BUDGET_EXCEEDED");
    expect(providers.calls).toHaveLength(before);
    expect(ledger.runs).toHaveLength(2);
  });

  it("ngân sách theo purpose: purpose khác vẫn chạy", async () => {
    const providers = fakeProviders();
    const { gateway, ledger } = build(providers);
    ledger.setDailyLimit("EVALUATION_EXPLAIN", "0");
    await expect(gateway.generate(request)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    await expect(gateway.generate({ ...request, purpose: "INSIGHT_DRAFT" })).resolves.toBeDefined();
  });

  it("chưa cấu hình ngân sách cho purpose -> chặn (fail closed), không gọi provider", async () => {
    const providers = fakeProviders();
    const { gateway } = build(providers, { limit: null });
    await expect(gateway.generate(request)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(providers.calls).toHaveLength(0);
  });

  it("chi tiêu của ngày hôm trước (theo giờ UTC+7) không tính vào ngân sách hôm nay", async () => {
    const providers = fakeProviders();
    let clock = new Date("2026-12-13T16:59:59.000Z");
    const ledger = new InMemoryLlmLedger(() => clock);
    ledger.setDailyLimit("EVALUATION_EXPLAIN", "0.0005");
    const spend = {
      purpose: "EVALUATION_EXPLAIN",
      provider: "gemini",
      model: "m",
      promptVersion: "p",
      evidencePackHash: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: "5.000000",
      latencyMs: 1,
      attempts: 1,
    } as const;
    await ledger.record(spend);
    const gateway = createLlmGateway({
      config: TEST_CONFIG,
      apiKeys: { gemini: GEMINI_KEY, openai: OPENAI_KEY },
      runs: ledger,
      budgets: ledger,
      fetch: providers.fetch,
      now: () => NOW,
    });
    // 16:59:59Z = 23:59:59 UTC+7 ngày 13; NOW = 12:30 UTC+7 ngày 14
    await expect(gateway.generate(request)).resolves.toBeDefined();
    clock = new Date("2026-12-13T17:00:00.000Z");
    await ledger.record(spend);
    await expect(gateway.generate(request)).rejects.toBeInstanceOf(LlmBudgetExceededError);
  });

  it("ngân sách cạn giữa chừng (sau attempt chính) -> không gọi fallback", async () => {
    const providers = fakeProviders({ gemini: "bad_schema" });
    const { gateway, ledger } = build(providers, { limit: "0.0005" });
    await expect(gateway.generate(request)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(providers.calls).toHaveLength(1);
    expect(ledger.runs).toHaveLength(1);
  });

  it("API key không xuất hiện trong log, kể cả khi lỗi mạng chứa key", async () => {
    const providers = fakeProviders({ gemini: "network", openai: "http500" });
    const { gateway, logger } = build(providers);
    await gateway.generate(request).catch(() => undefined);
    await gateway.generate({ ...request, purpose: "INSIGHT_DRAFT" }).catch(() => undefined);
    expect(logger.lines.length).toBeGreaterThan(0);
    for (const line of logger.lines) {
      expect(line).not.toContain(GEMINI_KEY);
      expect(line).not.toContain(OPENAI_KEY);
    }
  });

  it("recordVerifierResult cập nhật dòng ai_runs", async () => {
    const providers = fakeProviders();
    const { gateway, ledger } = build(providers);
    const result = await gateway.generate(request);
    await gateway.recordVerifierResult(result.usage.runId, "rejected");
    expect(ledger.runs[0]?.verifierResult).toBe("rejected");
  });
});

describe("estimateInputTokens", () => {
  it("keeps the text count for input without a video", () => {
    const input = { system: "sys", user: "hello", images: [{ mimeType: "image/png", dataBase64: "QUJD".repeat(100) }] };
    expect(estimateInputTokens(input)).toBe(Math.ceil(JSON.stringify(input).length / 4));
  });

  it("prices a video by its file size, not by its base64 text", () => {
    const bytes = 560_000;
    const dataBase64 = "A".repeat((bytes / 3) * 4);
    const withVideo = estimateInputTokens({ user: "u", videos: [{ mimeType: "video/mp4", dataBase64 }] });
    const without = estimateInputTokens({ user: "u" });
    expect(withVideo - without).toBe(Math.ceil(bytes / 280));
    expect(withVideo).toBeLessThan(Math.ceil(dataBase64.length / 4) / 10);
  });
});
