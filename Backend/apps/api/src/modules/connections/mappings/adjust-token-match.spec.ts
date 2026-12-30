import { findAdjustTokens } from "./adjust-token-match";

import type { AdjustTokenSearch } from "./adjust-token-match";
import type { AdjustAppListing, UnmappedApp } from "@adintel/platform-clients";

const APP = "app-1";
const OTHER = "app-2";
const app = (appId: string, storeId: string): UnmappedApp => ({ appId, storeId, os: "android" });
const listing = (appToken: string, storeId?: string): AdjustAppListing => ({
  appToken,
  name: appToken,
  stores: storeId === undefined ? [] : [{ os: "android", storeId, bundleId: null }],
});

// `count` Campaigns of one App, `each` installs on the Adjust app with this token.
function campaigns(appId: string, appToken: string, count: number, each: number): Partial<AdjustTokenSearch> {
  const ids = Array.from({ length: count }, (_, index) => `${appId}-${appToken}-${String(index)}`);
  return {
    installs: ids.map((id) => ({ app_token: appToken, campaign_id_network: id, installs: String(each) })),
    campaignApps: new Map(ids.map((id) => [id, appId])),
  };
}

function search(base: Partial<AdjustTokenSearch>, ...evidence: Partial<AdjustTokenSearch>[]) {
  return findAdjustTokens({
    apps: [app(APP, "com.example.one")],
    listings: [],
    held: new Set(),
    ...base,
    installs: evidence.flatMap((part) => part.installs ?? []),
    campaignApps: new Map(evidence.flatMap((part) => [...(part.campaignApps ?? [])])),
  });
}

describe("findAdjustTokens", () => {
  it("takes the only Adjust app with the Store ID, with or without Campaigns", () => {
    expect(search({ listings: [listing("tok", "com.example.one")] })).toEqual({
      found: [{ appId: APP, appToken: "tok", sameStoreId: true, campaigns: 0, installs: 0 }],
      unresolved: [],
    });
  });

  it("finds an app whose store is wrong in Adjust by the Campaigns it counted installs for", () => {
    const result = search({ listings: [listing("tok", "com.example.wrong")] }, campaigns(APP, "tok", 3, 50));
    expect(result.found).toEqual([{ appId: APP, appToken: "tok", sameStoreId: false, campaigns: 3, installs: 150 }]);
  });

  it("chooses among Adjust apps with the same Store ID by their Campaigns", () => {
    const listings = [listing("used", "com.example.one"), listing("idle", "com.example.one")];
    const result = search({ listings }, campaigns(APP, "used", 5, 100));
    expect(result.found.map((match) => match.appToken)).toEqual(["used"]);
  });

  it("does not go past the Adjust apps with the same Store ID, and offers the other one", () => {
    const listings = [listing("a", "com.example.one"), listing("b", "com.example.one"), listing("c")];
    const result = search({ listings }, campaigns(APP, "c", 5, 100));
    expect(result.found).toEqual([]);
    expect(result.unresolved[0]?.candidates.map((row) => [row.appToken, row.sameStoreId])).toEqual([
      ["c", false],
      ["a", true],
      ["b", true],
    ]);
  });

  it.each([
    ["too few Campaigns", [campaigns(APP, "tok", 2, 500)]],
    ["too few installs", [campaigns(APP, "tok", 3, 5)]],
    ["a token shared with another App", [campaigns(APP, "tok", 5, 80), campaigns(OTHER, "tok", 5, 20)]],
  ])("only suggests a token with %s", (_, evidence) => {
    const result = search({ listings: [listing("tok")] }, ...evidence);
    expect(result.found).toEqual([]);
    expect(result.unresolved).toEqual([
      { appId: APP, candidates: [expect.objectContaining({ appToken: "tok", sameStoreId: false })] },
    ]);
  });

  it("suggests both when the installs of the App are split between two tokens", () => {
    const result = search({}, campaigns(APP, "a", 5, 100), campaigns(APP, "b", 5, 90));
    expect(result.found).toEqual([]);
    expect(result.unresolved[0]?.candidates.map((row) => row.appToken)).toEqual(["a", "b"]);
  });

  it("says nothing about a token that mostly serves another App or is already held", () => {
    const result = search(
      { held: new Set(["held"]) },
      campaigns(APP, "mostly-other", 5, 10),
      campaigns(OTHER, "mostly-other", 5, 100),
      campaigns(APP, "held", 5, 100),
    );
    expect(result).toEqual({ found: [], unresolved: [{ appId: APP, candidates: [] }] });
  });
});
