import { validateConfig } from "./config";
import { LlmConfigError } from "./errors";
import { TEST_CONFIG } from "./test-support";

import type { LlmGatewayConfig } from "./config";

describe("validateConfig", () => {
  it("nhận cấu hình hợp lệ", () => {
    expect(validateConfig(TEST_CONFIG)).toBe(TEST_CONFIG);
  });

  it("từ chối temperature > 0.2", () => {
    const bad: LlmGatewayConfig = {
      ...TEST_CONFIG,
      purposes: { ...TEST_CONFIG.purposes, INSIGHT_DRAFT: { ...TEST_CONFIG.purposes.INSIGHT_DRAFT, temperature: 0.3 } },
    };
    expect(() => validateConfig(bad)).toThrow(LlmConfigError);
  });

  it("từ chối model không có giá", () => {
    const bad: LlmGatewayConfig = { ...TEST_CONFIG, pricing: {} };
    expect(() => validateConfig(bad)).toThrow(/Thiếu giá/);
  });

  it("từ chối fallback trùng provider chính", () => {
    const main = TEST_CONFIG.purposes.EVALUATION_EXPLAIN;
    const bad: LlmGatewayConfig = {
      ...TEST_CONFIG,
      purposes: {
        ...TEST_CONFIG.purposes,
        EVALUATION_EXPLAIN: { ...main, fallback: { provider: main.provider, model: main.model } },
      },
    };
    expect(() => validateConfig(bad)).toThrow(/trùng/);
  });

  it("từ chối giá không phải decimal", () => {
    const bad: LlmGatewayConfig = {
      ...TEST_CONFIG,
      pricing: {
        ...TEST_CONFIG.pricing,
        "gemini:gemini-2.5-flash": { inputUsdPerMillionTokens: "abc", outputUsdPerMillionTokens: "1" },
      },
    };
    expect(() => validateConfig(bad)).toThrow(LlmConfigError);
  });
});
