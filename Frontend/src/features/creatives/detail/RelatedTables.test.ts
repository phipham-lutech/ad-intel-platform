import { describe, expect, it } from "vitest";

import { buildDeliveryRows } from "./RelatedTables";

import type { CreativeAd, CreativeCampaign } from "../contract";

const campaign = (id: string): CreativeCampaign => ({
  id,
  name: `Campaign ${id}`,
  app_id: "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21",
  app_name: "XDrama",
  os: "android",
  platform: "meta",
  spend: "10.0000",
  status: "ACTIVE",
  impressions: { pending: false, value: "1000" },
});

const ad = (id: string, campaignId: string): CreativeAd => ({
  id,
  name: `Ad ${id}`,
  external_id: `1202${id}`,
  campaign_id: campaignId,
  campaign_name: `Campaign ${campaignId}`,
  spend: "5.0000",
  status: "CAMPAIGN_PAUSED",
});

describe("buildDeliveryRows", () => {
  it("puts every ad right under its campaign, keeping the campaign order", () => {
    const rows = buildDeliveryRows([campaign("a"), campaign("b")], [ad("1", "b"), ad("2", "a"), ad("3", "b")]);
    expect(rows.map((row) => row.id)).toEqual(["a", "ad-2", "b", "ad-1", "ad-3"]);
  });

  it("adds a campaign row without figures for an ad whose campaign has no Delivery in the range", () => {
    const rows = buildDeliveryRows([campaign("a")], [ad("1", "z")]);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ kind: "campaign", id: "z", name: "Campaign z", campaign: null });
    expect(rows[2]).toMatchObject({ kind: "ad", campaignId: "z" });
  });
});
