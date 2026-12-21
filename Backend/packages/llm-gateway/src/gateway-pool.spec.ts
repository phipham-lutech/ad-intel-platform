import { OpenAiAdapter } from "./adapters/openai";
import { LlmProviderError } from "./errors";
import { DefaultLlmGateway } from "./gateway";
import { LlmKeySecretError } from "./key-store";
import { InMemoryLlmLedger } from "./memory-ledger";
import { answerSchema, TEST_CONFIG } from "./test-support";

import type { PoolKeyRecord, KeyCredentials, KeyFailureWrite, LlmKeyStore, FinishAttempt } from "./key-store";
import type { LlmProvider, LlmProviderAdapter, ProviderCallResult } from "./types";

const NOW = new Date("2026-12-19T03:00:00.000Z");

type Behavior = "ok" | "rate" | "auth" | "transient" | "bad-output";

class FakeKeyStore implements LlmKeyStore {
  readonly failures: { keyId: string; write: KeyFailureWrite }[] = [];
  readonly finished: FinishAttempt[] = [];
  readonly okKeys: string[] = [];
  readonly attempts: string[] = [];
  constructor(
    public keys: PoolKeyRecord[],
    private readonly secrets: Record<string, KeyCredentials | "broken">,
  ) {}
  loadKeys(providers: readonly LlmProvider[]): Promise<readonly PoolKeyRecord[]> {
    return Promise.resolve(this.keys.filter((k) => providers.includes(k.provider)));
  }
  pooledProviders(): Promise<readonly LlmProvider[]> {
    return Promise.resolve([...new Set(this.keys.map((k) => k.provider))]);
  }
  credentialsOf(keyId: string): Promise<KeyCredentials> {
    const secret = this.secrets[keyId];
    if (secret === undefined || secret === "broken") return Promise.reject(new LlmKeySecretError());
    return Promise.resolve(secret);
  }
  beginAttempt(a: { keyId: string }): Promise<string> {
    this.attempts.push(a.keyId);
    return Promise.resolve(`att-${String(this.attempts.length)}`);
  }
  finishAttempt(_id: string, f: FinishAttempt): Promise<void> {
    this.finished.push(f);
    return Promise.resolve();
  }
  applyFailure(keyId: string, write: KeyFailureWrite): Promise<void> {
    this.failures.push({ keyId, write });
    return Promise.resolve();
  }
  markOk(keyId: string): Promise<void> {
    this.okKeys.push(keyId);
    return Promise.resolve();
  }
}

function record(id: string, overrides: Partial<PoolKeyRecord> = {}): PoolKeyRecord {
  return {
    id,
    label: id,
    provider: "gemini",
    status: "active",
    cooldownUntil: null,
    rpmLimit: 100,
    tpmLimit: 1_000_000,
    rpdLimit: 1000,
    minuteRequests: 0,
    minuteTokens: 0,
    usedToday: 0,
    lastUsedAtMs: 0,
    ...overrides,
  };
}

// Adapter giả: hành vi theo API key, ghi lại key đã dùng cho mỗi lượt gọi.
function behaviorAdapter(
  behaviors: Record<string, Behavior>,
  used: string[],
): (c: KeyCredentials) => LlmProviderAdapter {
  return (credentials) => {
    const apiKey = credentials.provider === "anthropic" ? "anthropic" : credentials.apiKey;
    return {
      provider: "gemini",
      call(): Promise<ProviderCallResult> {
        used.push(apiKey);
        const behavior = behaviors[apiKey] ?? "ok";
        if (behavior === "rate") return Promise.reject(new LlmProviderError("RATE_LIMITED", 429));
        if (behavior === "auth") return Promise.reject(new LlmProviderError("AUTH_REJECTED", 401));
        if (behavior === "transient") return Promise.reject(new LlmProviderError("HTTP_5XX", 503));
        const text = behavior === "bad-output" ? "not json" : JSON.stringify({ verdict: "scale", score: 3 });
        return Promise.resolve({ text, inputTokens: 10, outputTokens: 5 });
      },
    } as unknown as LlmProviderAdapter;
  };
}

function gatewayWith(store: FakeKeyStore, adapterFor: (c: KeyCredentials) => LlmProviderAdapter) {
  const ledger = new InMemoryLlmLedger();
  ledger.setDailyLimit("EVALUATION_EXPLAIN", "10");
  const gateway = new DefaultLlmGateway({
    config: TEST_CONFIG,
    adapters: [],
    runs: ledger,
    budgets: ledger,
    keys: store,
    adapterForKey: adapterFor,
    pooledProviders: ["gemini", "openai"],
    now: () => NOW,
  });
  return gateway;
}

const request = { purpose: "EVALUATION_EXPLAIN", input: { system: "s", user: "u" }, schema: answerSchema } as const;
const gemini = (apiKey: string): KeyCredentials => ({ provider: "gemini", apiKey });

describe("DefaultLlmGateway với kho key", () => {
  it("dùng khoá trong kho và đánh dấu active khi thành công", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1")], { k1: gemini("A") });
    const gw = gatewayWith(store, behaviorAdapter({}, used));
    const result = await gw.generate(request);
    expect(result.output).toEqual({ verdict: "scale", score: 3 });
    expect(used).toEqual(["A"]);
    expect(store.okKeys).toEqual(["k1"]);
    expect(store.finished[0]).toMatchObject({ outcome: "ok", tokens: 15 });
  });

  it("gặp rate limit thì cooling khoá đó và chuyển sang khoá khác của cùng provider", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1"), record("k2", { usedToday: 5 })], {
      k1: gemini("A"),
      k2: gemini("B"),
    });
    const gw = gatewayWith(store, behaviorAdapter({ A: "rate" }, used));
    const result = await gw.generate(request);
    expect(result.usage.attempts).toBe(2);
    expect(used).toEqual(["A", "B"]);
    expect(store.failures[0]).toMatchObject({
      keyId: "k1",
      write: { status: "cooling", errorCode: "quota_minute" },
    });
  });

  it("khoá không hợp lệ chuyển sang error, không thử lại khoá đó", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1"), record("k2", { usedToday: 5 })], {
      k1: gemini("A"),
      k2: gemini("B"),
    });
    const gw = gatewayWith(store, behaviorAdapter({ A: "auth" }, used));
    await gw.generate(request);
    expect(used).toEqual(["A", "B"]);
    expect(store.failures[0]).toMatchObject({ keyId: "k1", write: { status: "error", errorCode: "invalid_key" } });
  });

  it("lỗi tạm thời thử lại đúng khoá một lần, rồi đổi khoá", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1"), record("k2", { usedToday: 5 })], {
      k1: gemini("A"),
      k2: gemini("B"),
    });
    const gw = gatewayWith(store, behaviorAdapter({ A: "transient" }, used));
    await gw.generate(request);
    expect(used).toEqual(["A", "A", "B"]);
  });

  it("khoá không giải mã được bị đánh dấu error và bỏ qua", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1"), record("k2", { usedToday: 5 })], {
      k1: "broken",
      k2: gemini("B"),
    });
    const gw = gatewayWith(store, behaviorAdapter({}, used));
    await gw.generate(request);
    expect(used).toEqual(["B"]);
    expect(store.failures[0]).toMatchObject({ keyId: "k1", write: { status: "error", errorCode: "decrypt_failed" } });
  });

  it("hết khoá của provider chính thì chuyển sang fallback", async () => {
    const used: string[] = [];
    const cooling = record("k1", { status: "cooling", cooldownUntil: new Date(NOW.getTime() + 60_000) });
    const store = new FakeKeyStore([cooling, record("o1", { provider: "openai" })], {
      k1: gemini("A"),
      o1: { provider: "openai", apiKey: "O" },
    });
    const gw = gatewayWith(store, behaviorAdapter({}, used));
    const result = await gw.generate(request);
    expect(result.usage.provider).toBe("openai");
    expect(used).toEqual(["O"]);
  });

  it("không đổi khoá khi lỗi do nội dung trả về", async () => {
    const used: string[] = [];
    const store = new FakeKeyStore([record("k1"), record("k2", { usedToday: 5 })], {
      k1: gemini("A"),
      k2: gemini("B"),
    });
    const gw = gatewayWith(store, behaviorAdapter({ A: "bad-output" }, used));
    await expect(gw.generate(request)).rejects.toThrow();
    expect(used).toEqual(["A"]);
    expect(store.failures).toEqual([]);
  });

  it("OpenAI từ chối video: không cooldown khoá, chuyển sang Gemini mà không đổi khoá", async () => {
    const used: string[] = [];
    let openAiNetworkCalls = 0;
    const store = new FakeKeyStore([record("o1", { provider: "openai" }), record("g1")], {
      o1: { provider: "openai", apiKey: "O" },
      g1: gemini("A"),
    });
    const geminiAdapter = behaviorAdapter({}, used);
    const adapterFor = (credentials: KeyCredentials): LlmProviderAdapter =>
      credentials.provider === "openai"
        ? new OpenAiAdapter({
            apiKey: credentials.apiKey,
            fetch: () => {
              openAiNetworkCalls += 1;
              return Promise.reject(new Error("must not be called"));
            },
          })
        : geminiAdapter(credentials);
    const ledger = new InMemoryLlmLedger();
    ledger.setDailyLimit("INSIGHT_DRAFT", "10");
    const gw = new DefaultLlmGateway({
      config: TEST_CONFIG,
      adapters: [],
      runs: ledger,
      budgets: ledger,
      keys: store,
      adapterForKey: adapterFor,
      pooledProviders: ["gemini", "openai"],
      now: () => NOW,
    });
    const input = { user: "u", videos: [{ mimeType: "video/mp4", dataBase64: "VklE" }] };
    const result = await gw.generate({ ...request, purpose: "INSIGHT_DRAFT", input });
    expect(result.usage.provider).toBe("gemini");
    expect(openAiNetworkCalls).toBe(0);
    expect(used).toEqual(["A"]);
    expect(store.failures).toEqual([
      { keyId: "o1", write: { status: null, cooldownUntil: null, errorCode: "model_unavailable" } },
    ]);
  });
});
