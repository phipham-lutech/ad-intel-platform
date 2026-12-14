import { EVALUATION_EXPLAIN_PROMPT_VERSION } from "@adintel/llm-gateway";

import { gatewayConfigFor } from "./recommendation-llm";
import { loadApiEnv } from "../../../env";

import type { LlmGatewayConfig } from "@adintel/llm-gateway";

function explicitConfig(promptVersion: string): LlmGatewayConfig {
  const route = { provider: "gemini" as const, model: "m", temperature: 0.1, maxTokens: 512, promptVersion };
  return {
    purposes: {
      EVALUATION_EXPLAIN: route,
      INSIGHT_DRAFT: { ...route, promptVersion: "insight-v9" },
      CREATIVE_ATTRIBUTES: route,
    },
    pricing: { "gemini:m": { inputUsdPerMillionTokens: "1", outputUsdPerMillionTokens: "2" } },
  };
}

describe("gatewayConfigFor", () => {
  it("uses the prompt version of the code for EVALUATION_EXPLAIN by default", () => {
    const config = gatewayConfigFor(loadApiEnv({ GEMINI_API_KEY: "k" }), ["gemini"]);
    expect(config.purposes.EVALUATION_EXPLAIN.promptVersion).toBe(EVALUATION_EXPLAIN_PROMPT_VERSION);
  });

  it("keeps ai_runs.prompt_version equal to the prompt sent when an explicit config names another version", () => {
    const env = loadApiEnv({
      GEMINI_API_KEY: "k",
      LLM_GATEWAY_CONFIG_JSON: JSON.stringify(explicitConfig("my-own-version")),
    });
    const config = gatewayConfigFor(env, ["gemini"]);
    expect(config.purposes.EVALUATION_EXPLAIN.promptVersion).toBe(EVALUATION_EXPLAIN_PROMPT_VERSION);
    expect(config.purposes.EVALUATION_EXPLAIN.model).toBe("m");
    expect(config.purposes.INSIGHT_DRAFT.promptVersion).toBe("insight-v9");
  });
});
