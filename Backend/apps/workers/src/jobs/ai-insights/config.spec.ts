import { loadAiInsightsEnv } from "./config";

describe("loadAiInsightsEnv", () => {
  it("treats blank provider keys as unset", () => {
    const env = loadAiInsightsEnv({ GEMINI_API_KEY: "", OPENAI_API_KEY: "", LLM_GATEWAY_CONFIG_JSON: "" });
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.LLM_GATEWAY_CONFIG_JSON).toBeUndefined();
  });
});
