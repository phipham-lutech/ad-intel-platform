import { featureOfRoute, normalizeFeatureQuery } from "./audit.features";

describe("audit feature names", () => {
  it("uses the permission prefix when the route declared one", () => {
    expect(featureOfRoute("/api/v1/credentials/{id}", "connections.manage")).toBe("connections");
    expect(featureOfRoute("/api/v1/recommendations", "creatives.request_recommendation")).toBe("creatives");
  });

  it("maps hyphenated and nested routes to permission catalog features", () => {
    const cases: [string, string][] = [
      ["/api/v1/formula-versions/{id}/activate", "formulas"],
      ["/api/v1/fx-rates/{date}", "fx"],
      ["/api/v1/api-keys", "export_keys"],
      ["/api/v1/data-health/anomaly-holds/{id}/release", "data_health"],
      ["/api/v1/ad-accounts/{id}", "connections"],
      ["/api/v1/adjust-mappings/{app_id}", "connections"],
      ["/api/v1/naming-conventions", "connections"],
      ["/api/v1/credentials", "connections"],
      ["/api/v1/settings/security", "security"],
      ["/api/v1/auth/2fa/verify", "security"],
      ["/api/v1/users/{id}/overrides", "users"],
      ["/api/v1/roles/{id}", "users"],
      ["/api/v1/creatives/merge", "creatives"],
    ];
    for (const [route, feature] of cases) expect(featureOfRoute(route, null)).toBe(feature);
  });

  it("falls back to the first segment with hyphens turned into underscores", () => {
    expect(featureOfRoute("/api/v1/some-new-thing/{id}", null)).toBe("some_new_thing");
    expect(featureOfRoute("/api/v1", null)).toBe("unknown");
  });

  it("accepts a route segment or a catalog name as a filter and resolves it to the stored feature", () => {
    expect(normalizeFeatureQuery("credentials")).toBe("connections");
    expect(normalizeFeatureQuery("formula-versions")).toBe("formulas");
    expect(normalizeFeatureQuery("fx")).toBe("fx");
    expect(normalizeFeatureQuery("data-health")).toBe("data_health");
    expect(normalizeFeatureQuery("some-new-thing")).toBe("some_new_thing");
  });
});
