import {
  AD_FIELDS,
  AD_SET_FIELDS,
  ATOMIC_INSIGHT_FIELDS,
  CAMPAIGN_FIELDS,
  DAILY_ONLY_INSIGHT_FIELDS,
  DELIVERY_FIELDS,
  isRatioField,
} from "./fields";

describe("isRatioField", () => {
  it("flags the ratio and cost per fields the Meta API can compute", () => {
    for (const field of ["ctr", "cpc", "cpm", "cpp", "frequency", "cost_per_action_type", "inline_link_click_ctr"]) {
      expect(isRatioField(field)).toBe(true);
    }
    for (const field of ["purchase_roas", "website_ctr", "cost_per_inline_link_click", "conversion_rate_ranking"]) {
      expect(isRatioField(field)).toBe(true);
    }
  });

  it("lets the countable fields through", () => {
    for (const field of ["spend", "impressions", "clicks", "inline_link_clicks", "reach", "actions"]) {
      expect(isRatioField(field)).toBe(false);
    }
  });
});

describe("insight fields", () => {
  it("asks only for atomic numbers, never for a ratio", () => {
    for (const field of [...DELIVERY_FIELDS, ...DAILY_ONLY_INSIGHT_FIELDS]) {
      expect(isRatioField(field)).toBe(false);
      expect(ATOMIC_INSIGHT_FIELDS.has(field)).toBe(true);
    }
  });

  it("reads reach only when the pull is daily, because Meta has no hourly reach", () => {
    expect(DELIVERY_FIELDS).not.toContain("reach");
    expect(DAILY_ONLY_INSIGHT_FIELDS).toEqual(["reach"]);
  });

  it("carries the fields the Meta normalizer of data-core reads", () => {
    expect(DELIVERY_FIELDS).toEqual(
      expect.arrayContaining([
        "account_id",
        "account_currency",
        "campaign_id",
        "ad_id",
        "date_start",
        "date_stop",
        "spend",
        "impressions",
        "clicks",
        "inline_link_clicks",
        "actions",
        "video_play_actions",
      ]),
    );
  });

  it("leaves out video_3_sec_watched_actions: Graph v26 rejects it, Hook Views are the video_view action", () => {
    expect(DELIVERY_FIELDS).not.toContain("video_3_sec_watched_actions");
  });
});

describe("structure fields", () => {
  it("reads the app id of a campaign and the media of an ad", () => {
    expect(CAMPAIGN_FIELDS).toContain("id");
    expect(AD_SET_FIELDS.join(",")).toContain("promoted_object{application_id");
    expect(AD_FIELDS.join(",")).toMatch(/creative[^{]*\{[^}]*video_id[^}]*image_hash[^}]*thumbnail_url/);
  });

  it("asks for a 480 px thumbnail: Meta renders 64 px by default, too small to show or to read", () => {
    expect(AD_FIELDS).toContain(
      "creative.thumbnail_width(480).thumbnail_height(480){id,video_id,image_hash,thumbnail_url}",
    );
  });

  it("reads the shareable preview link of an ad, since the video file itself is not readable", () => {
    expect(AD_FIELDS).toContain("preview_shareable_link");
  });
});
