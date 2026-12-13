import { loadAdsManagementConfig } from "./config";

describe("loadAdsManagementConfig", () => {
  it("is disabled by default and needs no URL or key", () => {
    expect(loadAdsManagementConfig({})).toEqual({ enabled: false });
  });

  it("treats blank URL and key from an env file as unset", () => {
    const blank = { ADS_MANAGEMENT_ENABLED: "false", ADS_MANAGEMENT_URL: "", ADS_MANAGEMENT_API_KEY: "" };
    expect(loadAdsManagementConfig(blank)).toEqual({ enabled: false });
    expect(() => loadAdsManagementConfig({ ...blank, ADS_MANAGEMENT_ENABLED: "true" })).toThrow(/ADS_MANAGEMENT_URL/);
  });

  it("requires URL and API key once enabled", () => {
    expect(() => loadAdsManagementConfig({ ADS_MANAGEMENT_ENABLED: "true" })).toThrow(/ADS_MANAGEMENT_URL/);
  });

  it("reads the enabled settings with defaults", () => {
    expect(
      loadAdsManagementConfig({
        ADS_MANAGEMENT_ENABLED: "true",
        ADS_MANAGEMENT_URL: "https://ads.example.test",
        ADS_MANAGEMENT_API_KEY: "k",
      }),
    ).toEqual({
      enabled: true,
      baseUrl: "https://ads.example.test",
      apiKey: "k",
      pageSize: 200,
      timeoutMs: 20_000,
      maxPagesPerRun: 100,
    });
  });

  it("rejects a page size above the contract maximum of 500", () => {
    expect(() => loadAdsManagementConfig({ ADS_MANAGEMENT_PAGE_SIZE: "501" })).toThrow(/ADS_MANAGEMENT_PAGE_SIZE/);
  });
});
