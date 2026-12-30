import { randomBytes } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";

import { createPlatformReader, googleHours, metaHours, tiktokHours } from "./readers";
import { ZoneClock } from "../pullers/google/reporting-window";
import { CUSTOMER, SECRET_PLAIN, fakeGoogle, jsonResponse } from "../pullers/google/testing/fake-google";
import { HOURLY_BREAKDOWN } from "../pullers/meta/fields";

import type { TrackedAccount } from "../scheduler/types";
import type { Pool } from "pg";

const zone = new ZoneClock("America/New_York");
const startsMs = [Date.parse("2026-12-23T18:00:00Z")];

describe("account reports of the platforms", () => {
  it("reads the hours of Meta", () => {
    const row = { date_start: "2026-12-23", [HOURLY_BREAKDOWN]: "13:00:00 - 13:59:59", spend: "1.5", impressions: "7" };
    expect(metaHours({ data: [row] }, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 0 },
    ]);
  });

  it("refuses a report of Meta that goes on, instead of comparing half of it", () => {
    expect(() => metaHours({ data: [], paging: { next: "https://graph.facebook.com/next" } }, zone)).toThrow(
      "more than one page",
    );
  });

  it("reads the hours of TikTok", () => {
    const list = [
      {
        dimensions: { stat_time_hour: "2026-12-23 13:00:00" },
        metrics: { spend: "1.50", impressions: "7", clicks: "2" },
      },
    ];
    expect(tiktokHours({ list, page_info: { total_page: 1 } }, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 2 },
    ]);
    expect(() => tiktokHours({ list, page_info: { total_page: 2 } }, zone)).toThrow("more than one page");
  });

  it("reads the hours of Google Ads, whose JSON leaves zeros out", () => {
    const rows = [
      { segments: { date: "2026-12-23", hour: 13 }, metrics: { costMicros: "1500000", impressions: "7", clicks: "2" } },
      { segments: { date: "2026-12-23" }, metrics: {} },
    ];
    expect(googleHours(rows, zone)).toEqual([
      { localDate: "2026-12-23", startsMs, spend: 1.5, impressions: 7, clicks: 2 },
      {
        localDate: "2026-12-23",
        startsMs: [Date.parse("2026-12-23T05:00:00Z")],
        spend: 0,
        impressions: 0,
        clicks: 0,
      },
    ]);
  });
});

describe("the project quota of Google Ads", () => {
  it("is asked for before the call and blocked for the whole project when it is spent", async () => {
    const key = randomBytes(32).toString("base64");
    const row = {
      ad_account_id: "22222222-2222-4222-8222-222222222222",
      external_id: CUSTOMER,
      currency: "USD",
      timezone: "Asia/Ho_Chi_Minh",
      is_tracked: true,
      credential_id: "11111111-1111-4111-8111-111111111111",
      credential_status: "active",
      secret_enc: new SecretCipher(key).encrypt(SECRET_PLAIN),
      meta: {},
    };
    const error = {
      errorCode: { quotaError: "RESOURCE_EXHAUSTED" },
      details: { quotaErrorDetails: { rateScope: "DEVELOPER", retryDelay: "1800s" } },
    };
    const google = fakeGoogle({ ads: () => jsonResponse(429, { error: { details: [{ errors: [error] }] } }) });
    const limiter = {
      consume: jest.fn(() => Promise.resolve({ allowed: true as const })),
      block: jest.fn(() => Promise.resolve()),
      blockGroup: jest.fn(() => Promise.resolve()),
      holdBackground: jest.fn(() => Promise.resolve()),
    };
    const pool = { query: () => Promise.resolve({ rows: [row], rowCount: 1 }) } as unknown as Pool;
    const read = createPlatformReader({ pool, encryptionKey: key, limiter, fetch: google.fetch });
    const account = { platform: "google", externalId: CUSTOMER } as TrackedAccount;

    await expect(read(account, "2026-12-12")).rejects.toThrow("quota error RESOURCE_EXHAUSTED, scope DEVELOPER");

    expect(limiter.consume).toHaveBeenCalledWith(
      "google",
      CUSTOMER,
      1,
      expect.objectContaining({ background: true, quota: { group: "example-project", operations: 1 } }),
    );
    expect(limiter.blockGroup).toHaveBeenCalledWith("google", "example-project", 1_800_000);
    expect(limiter.holdBackground).toHaveBeenCalledWith("google", "example-project", 3 * 3_600_000);
    expect(limiter.block).not.toHaveBeenCalled();
  });
});
