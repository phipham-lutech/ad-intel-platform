import { InMemoryLlmLedger } from "./memory-ledger";
import { defaultLlmGatewayConfig, priceOf } from "./models";
import { applyPurposeSettings, mergeLlmCredentials, RefreshingLlmGateway, SqlLlmSettingsSource } from "./runtime";
import { answerSchema, capturingLogger, fakeProviders } from "./test-support";

import type { LlmSettings, LlmSettingsSource } from "./runtime";
import type { SqlExecutor } from "./sql-store";
import type { LlmProvider } from "./types";

const DEFAULTS = {
  EVALUATION_EXPLAIN: { promptVersion: "eval-v1", maxTokens: 2048 },
  INSIGHT_DRAFT: { promptVersion: "insight-v1", maxTokens: 1024 },
  CREATIVE_ATTRIBUTES: { promptVersion: "attrs-v1", maxTokens: 512 },
} as const;

const base = (providers: readonly [LlmProvider, ...LlmProvider[]]) => defaultLlmGatewayConfig(providers, DEFAULTS);

describe("defaultLlmGatewayConfig", () => {
  it("routes to the first two providers and gives Claude a low effort only when it is in the route", () => {
    const geminiFirst = base(["gemini", "openai"]).purposes.INSIGHT_DRAFT;
    expect(geminiFirst).toMatchObject({ provider: "gemini", fallback: { provider: "openai" }, temperature: 0.1 });
    expect(geminiFirst.effort).toBeUndefined();
    const claudeOnly = base(["anthropic"]).purposes.EVALUATION_EXPLAIN;
    expect(claudeOnly).toMatchObject({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" });
  });
});

describe("applyPurposeSettings", () => {
  const available = new Set<LlmProvider>(["gemini", "anthropic"]);

  it("replaces provider, model, effort and fallback, keeping maxTokens and the prompt version", () => {
    const { config, warnings } = applyPurposeSettings(
      base(["gemini", "anthropic"]),
      [
        {
          purpose: "EVALUATION_EXPLAIN",
          provider: "anthropic",
          model: "claude-opus-5-5",
          effort: "high",
          fallback: { provider: "gemini", model: "gemini-2.5-flash" },
        },
      ],
      available,
    );
    expect(warnings).toEqual([]);
    expect(config.purposes.EVALUATION_EXPLAIN).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
      fallback: { provider: "gemini", model: "gemini-2.5-flash" },
      temperature: 0.1,
      effort: "high",
      maxTokens: 2048,
      promptVersion: "eval-v1",
    });
  });

  it("prices a model outside the catalog like the most expensive one", () => {
    const { config } = applyPurposeSettings(
      base(["gemini"]),
      [{ purpose: "INSIGHT_DRAFT", provider: "gemini", model: "gemini-9-ultra", effort: null, fallback: null }],
      available,
    );
    expect(config.pricing["gemini:gemini-9-ultra"]).toEqual(
      priceOf({ provider: "anthropic", model: "claude-fable-5-2" }),
    );
  });

  it("skips a setting whose provider has no credential and drops an unavailable fallback", () => {
    const { config, warnings } = applyPurposeSettings(
      base(["gemini"]),
      [
        { purpose: "INSIGHT_DRAFT", provider: "openai", model: "gpt-4.1-mini", effort: null, fallback: null },
        {
          purpose: "CREATIVE_ATTRIBUTES",
          provider: "gemini",
          model: "gemini-2.5-flash",
          effort: "low",
          fallback: { provider: "openai", model: "gpt-4.1-mini" },
        },
      ],
      available,
    );
    expect(config.purposes.INSIGHT_DRAFT.provider).toBe("gemini");
    expect(config.purposes.CREATIVE_ATTRIBUTES.fallback).toBeUndefined();
    expect(config.purposes.CREATIVE_ATTRIBUTES.effort).toBeUndefined();
    expect(warnings).toHaveLength(2);
  });
});

describe("mergeLlmCredentials", () => {
  it("prefers the saved credential over the env key", () => {
    expect(mergeLlmCredentials({ gemini: "saved" }, { gemini: "env", openai: "env-openai" })).toEqual({
      gemini: "saved",
      openai: "env-openai",
    });
  });
});

class MutableSource implements LlmSettingsSource {
  loads = 0;
  fail = false;
  constructor(public settings: LlmSettings) {}

  load(): Promise<LlmSettings> {
    this.loads += 1;
    return this.fail ? Promise.reject(new Error("relation does not exist")) : Promise.resolve(this.settings);
  }
}

describe("RefreshingLlmGateway", () => {
  const request = { purpose: "INSIGHT_DRAFT", input: { user: "hi" }, schema: answerSchema } as const;

  function setup(settings: LlmSettings, env: { gemini?: string } = {}) {
    let clock = new Date("2026-12-19T03:00:00.000Z");
    const ledger = new InMemoryLlmLedger(() => clock);
    for (const purpose of ["EVALUATION_EXPLAIN", "INSIGHT_DRAFT", "CREATIVE_ATTRIBUTES"] as const) {
      ledger.setDailyLimit(purpose, "10");
    }
    const providers = fakeProviders();
    const source = new MutableSource(settings);
    const logger = capturingLogger();
    const gateway = new RefreshingLlmGateway({
      source,
      envCredentials: env,
      baseConfig: base,
      runs: ledger,
      budgets: ledger,
      fetch: providers.fetch,
      logger,
      now: () => clock,
    });
    const advance = (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    };
    return { gateway, source, providers, ledger, logger, advance };
  }

  it("is not configured without any key and says so instead of calling a provider", async () => {
    const { gateway, providers } = setup({ credentials: {}, purposes: [] });
    expect(await gateway.configured()).toBe(false);
    await expect(gateway.generate(request)).rejects.toMatchObject({ code: "AI_CONFIG_INVALID" });
    expect(providers.calls).toHaveLength(0);
  });

  it("uses the env key when nothing is saved, then the saved setting once the cache expires", async () => {
    const { gateway, source, providers, advance } = setup(
      { credentials: {}, purposes: [] },
      { gemini: "env-gemini-0123456789" },
    );
    await gateway.generate(request);
    expect(providers.calls[0]?.url).toContain("generativelanguage");

    source.settings = {
      credentials: { openai: "saved-openai-0123456789" },
      purposes: [{ purpose: "INSIGHT_DRAFT", provider: "openai", model: "gpt-4.1-mini", effort: null, fallback: null }],
    };
    advance(30_000);
    await gateway.generate(request);
    expect(source.loads).toBe(1);
    expect(providers.calls[1]?.url).toContain("generativelanguage");

    advance(31_000);
    await gateway.generate(request);
    expect(source.loads).toBe(2);
    expect(providers.calls[2]?.url).toContain("api.openai.com");
  });

  it("keeps the last routing when the settings cannot be read", async () => {
    const { gateway, source, advance, logger } = setup({
      credentials: { gemini: "saved-gemini-0123456789" },
      purposes: [],
    });
    expect(await gateway.configured()).toBe(true);
    source.fail = true;
    advance(61_000);
    expect(await gateway.configured()).toBe(true);
    expect(logger.lines.some((line) => line.includes("could not be read"))).toBe(true);
  });

  it("falls back to env keys when the very first read fails", async () => {
    const { gateway, source } = setup({ credentials: {}, purposes: [] }, { gemini: "env-gemini-0123456789" });
    source.fail = true;
    expect(await gateway.configured()).toBe(true);
  });

  it("loads once for concurrent callers", async () => {
    const { gateway, source } = setup({ credentials: { gemini: "saved-gemini-0123456789" }, purposes: [] });
    await Promise.all([gateway.configured(), gateway.configured(), gateway.configured()]);
    expect(source.loads).toBe(1);
  });
});

describe("SqlLlmSettingsSource", () => {
  function executor(credentialRows: Record<string, unknown>[], purposeRows: Record<string, unknown>[]): SqlExecutor {
    return {
      query: (text) => Promise.resolve({ rows: text.includes("FROM credentials") ? credentialRows : purposeRows }),
    };
  }
  const decrypt = (stored: string): string => stored.replace(/^enc:/, "");

  it("decrypts the active LLM credentials and reads the purpose rows", async () => {
    const source = new SqlLlmSettingsSource(
      executor(
        [
          { platform_code: "gemini", secret_enc: `enc:${JSON.stringify({ api_key: "g-key" })}` },
          {
            platform_code: "anthropic",
            secret_enc: `enc:${JSON.stringify({
              base_url: "https://gateway.example.test/",
              auth_token: "tok",
              custom_headers: "X-Lutech-User: u1",
            })}`,
          },
          { platform_code: "openai", secret_enc: "enc:not json" },
        ],
        [
          {
            purpose: "INSIGHT_DRAFT",
            provider: "anthropic",
            model: "claude-sonnet-5-5",
            effort: "medium",
            fallback_provider: "gemini",
            fallback_model: "gemini-2.5-flash",
          },
          {
            purpose: "BOGUS",
            provider: "gemini",
            model: "x",
            effort: null,
            fallback_provider: null,
            fallback_model: null,
          },
        ],
      ),
      decrypt,
    );
    const settings = await source.load();
    expect(settings.credentials).toEqual({
      gemini: "g-key",
      anthropic: {
        baseUrl: "https://gateway.example.test",
        authToken: "tok",
        customHeaders: { "X-Lutech-User": "u1" },
      },
    });
    expect(settings.purposes).toEqual([
      {
        purpose: "INSIGHT_DRAFT",
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        effort: "medium",
        fallback: { provider: "gemini", model: "gemini-2.5-flash" },
      },
    ]);
  });

  it("reads no credential without a decrypt function", async () => {
    const source = new SqlLlmSettingsSource(executor([{ platform_code: "gemini", secret_enc: "x" }], []), null);
    expect((await source.load()).credentials).toEqual({});
  });
});
