import { LlmConfigError, RefreshingLlmGateway } from "@adintel/llm-gateway";

import { loadAiInsightsEnv } from "./config";
import { createInsightLlm, gatewayConfigFor, llmKeyStore } from "./llm";
import { INSIGHT_DRAFT_PROMPT_VERSION } from "./prompt";
import { TEST_LLM_CONFIG } from "./testing/fixtures";

import type { AiBudgetStore, AiRunStore, LlmKeyStore } from "@adintel/llm-gateway";
import type { Pool } from "pg";

const store = {} as AiRunStore & AiBudgetStore;

describe("loadAiInsightsEnv", () => {
  it("has defaults and keeps the batch inside what the output contract allows", () => {
    expect(loadAiInsightsEnv({})).toMatchObject({
      AI_INSIGHTS_MAX_CANDIDATES_PER_CALL: 10,
      AI_INSIGHTS_MAX_CALLS_PER_RUN: 20,
    });
    expect(() => loadAiInsightsEnv({ AI_INSIGHTS_MAX_CANDIDATES_PER_CALL: "11" })).toThrow();
    expect(() => loadAiInsightsEnv({ AI_INSIGHTS_MAX_CALLS_PER_RUN: "0" })).toThrow();
  });
});

describe("gatewayConfigFor", () => {
  it("routes INSIGHT_DRAFT to the first provider with the other as fallback and the version of the prompt", () => {
    const config = gatewayConfigFor({}, ["gemini", "openai"]);
    expect(config.purposes.INSIGHT_DRAFT).toMatchObject({
      provider: "gemini",
      fallback: { provider: "openai" },
      promptVersion: INSIGHT_DRAFT_PROMPT_VERSION,
    });
    expect(config.purposes.INSIGHT_DRAFT.temperature).toBeLessThanOrEqual(0.2);
  });

  it("pins the prompt version over an explicit config, and says so", () => {
    const explicit = {
      ...TEST_LLM_CONFIG,
      purposes: {
        ...TEST_LLM_CONFIG.purposes,
        INSIGHT_DRAFT: { ...TEST_LLM_CONFIG.purposes.INSIGHT_DRAFT, promptVersion: "stale-v0" },
      },
    };
    const warnings: string[] = [];
    const config = gatewayConfigFor({ LLM_GATEWAY_CONFIG_JSON: JSON.stringify(explicit) }, ["gemini"], {
      info: () => undefined,
      warn: (message) => warnings.push(message),
    });
    expect(config.purposes.INSIGHT_DRAFT.promptVersion).toBe(INSIGHT_DRAFT_PROMPT_VERSION);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("stale-v0");
  });
});

describe("createInsightLlm", () => {
  it("fails a generate call, not the worker start, when no provider key is configured", async () => {
    const llm = createInsightLlm(store, {});
    await expect(llm.gateway.generate({} as never)).rejects.toThrow(LlmConfigError);
    await expect(llm.configured()).resolves.toBe(false);
  });

  it("takes a key saved in Settings when the env has none", async () => {
    const settings = { load: () => Promise.resolve({ credentials: { gemini: "saved-0123456789" }, purposes: [] }) };
    const llm = createInsightLlm(store, {}, undefined, settings);
    expect(llm.gateway).toBeInstanceOf(RefreshingLlmGateway);
    expect(llm.gateway instanceof RefreshingLlmGateway && (await llm.gateway.configured())).toBe(true);
  });

  it("takes a key that only exists in the AI key pool", async () => {
    const pool = { pooledProviders: () => Promise.resolve(["gemini_gateway"]) } as unknown as LlmKeyStore;
    const llm = createInsightLlm(store, {}, undefined, undefined, pool);
    expect(llm.gateway instanceof RefreshingLlmGateway && (await llm.gateway.configured())).toBe(true);
  });

  it("builds a gateway when a key exists", async () => {
    const llm = createInsightLlm(store, { GEMINI_API_KEY: "AIzaSyTEST-key-0123456789" });
    expect(typeof llm.gateway.generate).toBe("function");
    await expect(llm.configured()).resolves.toBe(true);
    expect(typeof llm.runLog.recordVerifierResult).toBe("function");
  });
});

describe("llmKeyStore", () => {
  const pool = { query: () => Promise.resolve({ rows: [] }) } as unknown as Pick<Pool, "query">;

  it("has no pool to read without CREDENTIAL_ENCRYPTION_KEY, since the secrets cannot be decrypted", () => {
    expect(llmKeyStore(pool, {})).toBeUndefined();
    expect(llmKeyStore(pool, { CREDENTIAL_ENCRYPTION_KEY: "" })).toBeUndefined();
  });

  it("reads the pool once the encryption key is set", async () => {
    const keys = llmKeyStore(pool, { CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") });
    await expect(keys?.pooledProviders()).resolves.toEqual([]);
  });
});
