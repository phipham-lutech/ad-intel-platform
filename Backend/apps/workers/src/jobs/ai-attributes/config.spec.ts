import { loadAiAttributesConfig } from "./config";

describe("loadAiAttributesConfig", () => {
  it("defaults the Spend threshold to 200 USD and the batch to 10", () => {
    expect(loadAiAttributesConfig({})).toMatchObject({ minSpendUsd: "200", batchSize: 10 });
  });

  it("reads the Spend threshold and batch size from the environment", () => {
    const config = loadAiAttributesConfig({ AI_ATTRIBUTES_MIN_SPEND_USD: "350.5", AI_ATTRIBUTES_BATCH_SIZE: "25" });
    expect(config).toMatchObject({ minSpendUsd: "350.5", batchSize: 25 });
  });

  it.each(["-1", "abc", "1e3", "12."])("rejects AI_ATTRIBUTES_MIN_SPEND_USD=%s", (value) => {
    expect(() => loadAiAttributesConfig({ AI_ATTRIBUTES_MIN_SPEND_USD: value })).toThrow(/AI_ATTRIBUTES_MIN_SPEND_USD/);
  });
});
