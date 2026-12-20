import { attributesGatewayConfig, createAttributesGateway } from "./llm";
import { CREATIVE_ATTRIBUTES_PROMPT_VERSION } from "./prompt";
import { FAKE_CONFIG } from "./testing/fakes";

import type { AiBudgetStore, AiRunStore, LlmKeyStore } from "@adintel/llm-gateway";

const store = {} as AiRunStore & AiBudgetStore;

describe("attributesGatewayConfig", () => {
  it("routes CREATIVE_ATTRIBUTES to Gemini with OpenAI as the fallback and the version of the prompt", () => {
    const config = attributesGatewayConfig({}, ["gemini", "openai"]);
    expect(config.purposes.CREATIVE_ATTRIBUTES).toMatchObject({
      provider: "gemini",
      model: "gemini-2.5-flash",
      fallback: { provider: "openai", model: "gpt-4.1-mini" },
      promptVersion: CREATIVE_ATTRIBUTES_PROMPT_VERSION,
    });
    // Gemini 2.5 counts thinking tokens against the output cap; 11 Attributes and a summary need room.
    expect(config.purposes.CREATIVE_ATTRIBUTES.maxTokens).toBeGreaterThanOrEqual(2048);
  });

  it("pins the prompt version over an explicit config, and says so", () => {
    const explicit = {
      ...FAKE_CONFIG,
      purposes: {
        ...FAKE_CONFIG.purposes,
        CREATIVE_ATTRIBUTES: { ...FAKE_CONFIG.purposes.CREATIVE_ATTRIBUTES, promptVersion: "attrs-v1", maxTokens: 900 },
      },
    };
    const warnings: string[] = [];
    const config = attributesGatewayConfig({ LLM_GATEWAY_CONFIG_JSON: JSON.stringify(explicit) }, ["gemini"], {
      info: () => undefined,
      warn: (message) => warnings.push(message),
    });
    expect(config.purposes.CREATIVE_ATTRIBUTES).toMatchObject({ promptVersion: "attrs-v3", maxTokens: 900 });
    expect(warnings.some((warning) => warning.includes("attrs-v1"))).toBe(true);
  });
});

describe("createAttributesGateway", () => {
  it("reports no provider when neither the env nor Settings has a key, so the tick can idle", async () => {
    await expect(createAttributesGateway(store, {}).configured()).resolves.toBe(false);
  });

  it("is configured by an env key or by a key saved in Settings", async () => {
    await expect(createAttributesGateway(store, { OPENAI_API_KEY: "sk-test-0123456789" }).configured()).resolves.toBe(
      true,
    );
    const saved = {
      credentials: {
        anthropic: { baseUrl: "https://gateway.example.test", authToken: "tok-0123456789", customHeaders: {} },
      },
      purposes: [],
    };
    const gateway = createAttributesGateway(store, {}, undefined, { load: () => Promise.resolve(saved) });
    await expect(gateway.configured()).resolves.toBe(true);
  });

  it("is configured by a key that only exists in the AI key pool", async () => {
    const pool = { pooledProviders: () => Promise.resolve(["gemini_gateway"]) } as unknown as LlmKeyStore;
    await expect(createAttributesGateway(store, {}, undefined, undefined, pool).configured()).resolves.toBe(true);
  });

  it("stays idle when the AI key pool is empty", async () => {
    const pool = { pooledProviders: () => Promise.resolve([]) } as unknown as LlmKeyStore;
    await expect(createAttributesGateway(store, {}, undefined, undefined, pool).configured()).resolves.toBe(false);
  });
});
