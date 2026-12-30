import { AdjustClient } from "./client";
import { AdjustPlatformError } from "./errors";

const TOKEN = "fixture-adjust-token-aaaaaaaaaaaa";

type FetchMock = jest.Mock<Promise<Response>, [string, (RequestInit | undefined)?]>;

function respond(make: () => Response): FetchMock {
  return jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>(() => Promise.resolve(make()));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("phải bị từ chối");
}

function firstCall(fetchMock: FetchMock): { url: URL; init: RequestInit | undefined } {
  const call = fetchMock.mock.calls[0];
  if (call === undefined) throw new Error("fetch chưa được gọi");
  return { url: new URL(call[0]), init: call[1] };
}

const QUERY = { appTokens: ["tok1", "tok2"], fromDay: "2026-12-01", toDay: "2026-12-07" };

describe("AdjustClient.fetchReport", () => {
  it("asks for 100% of the revenue so Adjust never takes a store fee off before data-core does", async () => {
    const fetchMock = respond(() => json({ rows: [] }));
    await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, { ...QUERY, cohortDays: [0] });

    expect(firstCall(fetchMock).url.searchParams.get("iap_revenue_mode")).toBe("GROSS_100");
  });

  it("asks for USD so a group of apps set up in different currencies comes back in one", async () => {
    const fetchMock = respond(() => json({ rows: [] }));
    await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, { ...QUERY, includeCountry: true });

    expect(firstCall(fetchMock).url.searchParams.get("currency")).toBe("USD");
  });

  it("gọi Report Service với utc_offset=+07:00, token ở header, parse hàng", async () => {
    const fetchMock = respond(() =>
      json({
        rows: [
          {
            day: "2026-12-01",
            app_token: "tok1",
            os_name: "ios",
            campaign_id_network: "c1",
            installs: "0",
            ad_revenue_total_d0: "1.5",
          },
        ],
      }),
    );
    const rows = await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, { ...QUERY, cohortDays: [0] });

    const { url, init } = firstCall(fetchMock);
    expect(url.origin + url.pathname).toBe("https://automate.adjust.com/reports-service/report");
    expect(url.searchParams.get("utc_offset")).toBe("+07:00");
    expect(url.searchParams.get("app_token__in")).toBe("tok1,tok2");
    expect(url.searchParams.get("date_period")).toBe("2026-12-01:2026-12-07");
    expect(url.searchParams.get("dimensions")).toBe("day,app_token,os_name,campaign_id_network");
    expect(url.searchParams.get("metrics")).toContain("ad_revenue_total_d0");
    expect(url.searchParams.get("metrics")).toContain("installs");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(url.toString()).not.toContain(TOKEN);
    expect(rows[0]?.attributed_installs).toBe("0");
    expect(rows[0]?.creative_id_network).toBeNull();
    expect(rows[0]?.cohort.d0?.ad_rev).toBe("1.5");
    expect(rows[0]?.cohort.d0?.iap_rev).toBeNull();
  });

  it("includeCountry adds country_code to the dimensions and reads it on every row", async () => {
    const fetchMock = respond(() =>
      json({
        rows: [
          { day: "2026-12-01", app_token: "tok1", os_name: "ios", campaign_id_network: "c1", country_code: "us" },
          { day: "2026-12-01", app_token: "tok1", os_name: "ios", campaign_id_network: "c1" },
        ],
      }),
    );
    const rows = await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, { ...QUERY, includeCountry: true });
    expect(firstCall(fetchMock).url.searchParams.get("dimensions")).toBe(
      "day,app_token,os_name,campaign_id_network,country_code",
    );
    expect(rows.map((row) => row.country_code)).toEqual(["us", null]);
  });

  it("leaves the country out of the plain cohort query", async () => {
    const fetchMock = respond(() =>
      json({ rows: [{ day: "2026-12-01", app_token: "tok1", os_name: "ios", campaign_id_network: "c1" }] }),
    );
    const rows = await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY);
    expect(firstCall(fetchMock).url.searchParams.get("dimensions")).not.toContain("country");
    expect(rows[0]?.country_code).toBeNull();
  });

  it("includeCreative thêm creative_id_network vào dimensions", async () => {
    const fetchMock = respond(() => json({ rows: [] }));
    await new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, { ...QUERY, includeCreative: true });
    expect(firstCall(fetchMock).url.searchParams.get("dimensions")).toBe(
      "day,app_token,os_name,campaign_id_network,creative_id_network",
    );
  });

  it("từ chối đầu vào sai trước khi gọi mạng", async () => {
    const fetchMock = respond(() => json({ rows: [] }));
    const client = new AdjustClient({ fetch: fetchMock });
    await expect(client.fetchReport(TOKEN, { ...QUERY, appTokens: [] })).rejects.toThrow(RangeError);
    await expect(client.fetchReport(TOKEN, { ...QUERY, fromDay: "2026-12-09" })).rejects.toThrow(RangeError);
    await expect(client.fetchReport(TOKEN, { ...QUERY, toDay: "12/07/2026" })).rejects.toThrow(RangeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [401, "ADJUST_TOKEN_REJECTED", "UNPROCESSABLE"],
    [403, "ADJUST_FORBIDDEN", "UNPROCESSABLE"],
    [400, "ADJUST_REQUEST_REJECTED", "UNPROCESSABLE"],
    [429, "ADJUST_RATE_LIMITED", "UPSTREAM"],
    [500, "ADJUST_UNAVAILABLE", "UPSTREAM"],
    [503, "ADJUST_UNAVAILABLE", "UPSTREAM"],
  ])("HTTP %i ⇒ %s, không lộ chữ của Adjust hay token", async (status, reason, code) => {
    const fetchMock = respond(() => json({ message: `echo ${TOKEN}` }, status));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY));
    expect(error).toBeInstanceOf(AdjustPlatformError);
    expect(error).toMatchObject({ reason, code, httpStatus: status });
    expect(String(error) + JSON.stringify(error)).not.toContain(TOKEN);
  });

  it("400 'Invalid app tokens' ⇒ ADJUST_APP_REFUSED: app không đọc được, không phải request sai tham số", async () => {
    const body = {
      error_code: "request_error",
      error_desc: "Invalid app tokens. No apps matching the given app filters combination loc=app_tokens",
    };
    const fetchMock = respond(() => json(body, 400));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY));
    expect(error).toBeInstanceOf(AdjustPlatformError);
    expect(error).toMatchObject({ reason: "ADJUST_APP_REFUSED", code: "UNPROCESSABLE", httpStatus: 400 });
    expect(String(error)).not.toContain("Invalid app tokens");
  });

  it("400 với lỗi khác vẫn là ADJUST_REQUEST_REJECTED", async () => {
    const fetchMock = respond(() => json({ error_code: "request_error", error_desc: "Invalid metric" }, 400));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY));
    expect(error).toMatchObject({ reason: "ADJUST_REQUEST_REJECTED" });
  });

  it("lỗi mạng ⇒ ADJUST_UNAVAILABLE, chỉ giữ tên lỗi", async () => {
    const fetchMock = jest.fn(() => Promise.reject(new TypeError(`fetch failed https://x?token=${TOKEN}`)));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY));
    expect(error).toMatchObject({ reason: "ADJUST_UNAVAILABLE" });
    expect(String(error)).toContain("TypeError");
    expect(String(error)).not.toContain(TOKEN);
  });

  it("body không phải JSON ⇒ ADJUST_RESPONSE_INVALID", async () => {
    const fetchMock = respond(() => new Response("<html>", { status: 200 }));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).fetchReport(TOKEN, QUERY));
    expect(error).toMatchObject({ reason: "ADJUST_RESPONSE_INVALID" });
  });
});

describe("AdjustClient.verifyToken", () => {
  it("hỏi filters_data danh sách app, chỉ cần API token ở header", async () => {
    const fetchMock = respond(() => json([]));
    await new AdjustClient({ fetch: fetchMock }).verifyToken(TOKEN);

    const { url, init } = firstCall(fetchMock);
    expect(url.origin + url.pathname).toBe("https://automate.adjust.com/reports-service/filters_data");
    expect(url.searchParams.get("required_filters")).toBe("apps");
    expect(url.searchParams.has("app_token__in")).toBe(false);
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(url.toString()).not.toContain(TOKEN);
  });

  it("chấp nhận 204 và body không đọc được: chỉ mã trạng thái quyết định", async () => {
    await expect(
      new AdjustClient({ fetch: respond(() => new Response(null, { status: 204 })) }).verifyToken(TOKEN),
    ).resolves.toBeUndefined();
    await expect(
      new AdjustClient({ fetch: respond(() => new Response("<html>", { status: 200 })) }).verifyToken(TOKEN),
    ).resolves.toBeUndefined();
  });

  it.each([
    [401, "ADJUST_TOKEN_REJECTED"],
    [403, "ADJUST_FORBIDDEN"],
    [429, "ADJUST_RATE_LIMITED"],
    [503, "ADJUST_UNAVAILABLE"],
  ])("HTTP %i ⇒ %s", async (status, reason) => {
    const fetchMock = respond(() => json({ message: `echo ${TOKEN}` }, status));
    const error = await rejection(new AdjustClient({ fetch: fetchMock }).verifyToken(TOKEN));
    expect(error).toMatchObject({ reason, httpStatus: status });
    expect(String(error) + JSON.stringify(error)).not.toContain(TOKEN);
  });
});

describe("AdjustClient.listApps", () => {
  it("đọc danh sách app từ filters_data, token ở header", async () => {
    const fetchMock = respond(() =>
      json({
        apps: [
          {
            id: "tok1",
            name: "Game",
            stores: { google_play: { configured: true, platform: "android", store_id: "com.g", bundle_id: "com.g" } },
          },
        ],
      }),
    );
    const apps = await new AdjustClient({ fetch: fetchMock }).listApps(TOKEN);

    const { url, init } = firstCall(fetchMock);
    expect(url.origin + url.pathname).toBe("https://automate.adjust.com/reports-service/filters_data");
    expect(url.searchParams.get("required_filters")).toBe("apps");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(apps).toEqual([
      { appToken: "tok1", name: "Game", stores: [{ os: "android", storeId: "com.g", bundleId: "com.g" }] },
    ]);
  });

  it("body không phải JSON ⇒ ADJUST_RESPONSE_INVALID", async () => {
    const error = await rejection(
      new AdjustClient({ fetch: respond(() => new Response("<html>", { status: 200 })) }).listApps(TOKEN),
    );
    expect(error).toMatchObject({ reason: "ADJUST_RESPONSE_INVALID" });
  });
});

describe("AdjustClient.fetchSkan", () => {
  it("gọi cùng Report Service với dimension/metric SKAN và parse", async () => {
    const fetchMock = respond(() =>
      json({ rows: [{ day: "2026-12-01", app_token: "tok1", campaign_id_network: "c1", skad_installs: "3" }] }),
    );
    const rows = await new AdjustClient({ fetch: fetchMock }).fetchSkan(TOKEN, QUERY);
    const { url } = firstCall(fetchMock);
    expect(url.searchParams.get("metrics")).toBe("skad_installs,skad_total_installs");
    expect(url.searchParams.get("utc_offset")).toBe("+07:00");
    expect(rows).toEqual([
      {
        day: "2026-12-01",
        app_token: "tok1",
        campaign_id_network: "c1",
        skan_installs: "3",
        skan_total_installs: null,
      },
    ]);
  });
});

describe("AdjustClient.fetchCampaignInstalls", () => {
  it("asks for one row per app and Campaign over the range and leaves out installs without a Campaign", async () => {
    const fetchMock = respond(() =>
      json({
        rows: [
          { app_token: "tok1", campaign_id_network: "c1", installs: "3" },
          { app_token: "tok1", campaign_id_network: "", installs: "9" },
        ],
      }),
    );
    const rows = await new AdjustClient({ fetch: fetchMock }).fetchCampaignInstalls(TOKEN, QUERY);
    const { url } = firstCall(fetchMock);
    expect(url.searchParams.get("dimensions")).toBe("app_token,campaign_id_network");
    expect(url.searchParams.get("metrics")).toBe("installs");
    expect(url.searchParams.get("app_token__in")).toBe("tok1,tok2");
    expect(url.searchParams.get("date_period")).toBe("2026-12-01:2026-12-07");
    expect(rows).toEqual([{ app_token: "tok1", campaign_id_network: "c1", installs: "3" }]);
  });
});
