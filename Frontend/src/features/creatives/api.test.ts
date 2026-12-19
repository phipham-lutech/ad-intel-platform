import { describe, expect, it } from "vitest";

import { buildCreativeQuery } from "./api";

const NOW = new Date("2026-12-13T02:15:00Z");
const BASE = { app: "all", os: "all", platform: "all", range: "30d" } as const;

describe("buildCreativeQuery", () => {
  it("sends only the resolved UTC+7 window for default filters and options", () => {
    expect(buildCreativeQuery(BASE, {}, NOW)).toEqual({ from: "2026-11-14", to: "2026-12-13" });
  });

  it("maps global filters and list options to the contract parameter names", () => {
    const query = buildCreativeQuery(
      { app: "3f2c8a8e", os: "ios", platform: "tiktok", range: "7d" },
      {
        label: "winner",
        q: "ugc",
        attribute: "hook_type",
        attributeValue: "question",
        missingAttributes: true,
        sort: "ipm",
        order: "desc",
        cursor: "abc",
        limit: 24,
      },
      NOW,
    );
    expect(query).toEqual({
      from: "2026-12-07",
      to: "2026-12-13",
      app_id: "3f2c8a8e",
      os: "ios",
      platform: "tiktok",
      label: "winner",
      q: "ugc",
      attribute: "hook_type",
      attribute_value: "question",
      missing_attributes: true,
      sort: "ipm",
      order: "desc",
      cursor: "abc",
      limit: 24,
    });
  });

  it("drops blank search text and an attribute value without an attribute", () => {
    expect(buildCreativeQuery(BASE, { q: "  ", attributeValue: "question" }, NOW)).toEqual({
      from: "2026-11-14",
      to: "2026-12-13",
    });
  });

  it("omits missing_attributes when false", () => {
    expect(buildCreativeQuery(BASE, { missingAttributes: false }, NOW)).not.toHaveProperty("missing_attributes");
  });
});
