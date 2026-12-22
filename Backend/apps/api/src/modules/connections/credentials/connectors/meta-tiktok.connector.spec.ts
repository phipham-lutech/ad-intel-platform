import { GraphApiClient, TiktokClient } from "@adintel/platform-clients";

import { MetaConnector } from "./meta.connector";
import { TiktokConnector } from "./tiktok.connector";
import { CredentialRejectedError, PlatformUnavailableError } from "../../connections.errors";

import type { CredentialDraft } from "../../connections.schemas";
import type { FetchLike } from "@adintel/platform-clients";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function metaDraft(): CredentialDraft {
  return {
    provider: "meta",
    kind: "system_user_token",
    label: "Meta",
    secret: { access_token: "EAAB-token", app_id: "99", app_secret: "shh" },
  };
}

function tiktokDraft(): CredentialDraft {
  return {
    provider: "tiktok",
    kind: "auth_code",
    label: "TikTok",
    secret: { app_id: "77", app_secret: "tt-secret", auth_code: "one-time-code" },
  };
}

function metaConnector(fetchImpl: FetchLike): MetaConnector {
  return new MetaConnector(new GraphApiClient({ fetch: fetchImpl, options: { maxRetries: 0, baseDelayMs: 0 } }));
}

describe("MetaConnector", () => {
  it("lists the managed ad accounts with act_ ids and skips ones without currency or timezone", async () => {
    const urls: string[] = [];
    const connector = metaConnector((url) => {
      urls.push(url);
      return Promise.resolve(
        json({
          data: [
            { id: "act_111", account_id: "111", name: "LT Games", currency: "vnd", timezone_name: "Asia/Ho_Chi_Minh" },
            { id: "act_222", account_id: "222", name: " ", currency: "USD", timezone_name: "America/Los_Angeles" },
            { id: "act_333", account_id: "333", name: "No tz", currency: "USD" },
          ],
        }),
      );
    });

    const result = await connector.validate(metaDraft());

    expect(result.accounts).toEqual([
      { externalId: "act_111", name: "LT Games", currency: "VND", timezone: "Asia/Ho_Chi_Minh" },
      { externalId: "act_222", name: "act_222", currency: "USD", timezone: "America/Los_Angeles" },
    ]);
    expect(result.storedSecret).toEqual({ access_token: "EAAB-token", app_id: "99", app_secret: "shh" });
    expect(JSON.stringify(result.meta)).not.toMatch(/EAAB|shh/);
    expect(urls[0]).toContain("/me/adaccounts");
  });

  it("reads account_status: disabled and closed are inactive, ACTIVE is active, the rest unknown", async () => {
    const row = (id: string, status?: number): Record<string, unknown> => ({
      id: `act_${id}`,
      account_id: id,
      name: id,
      currency: "USD",
      timezone_name: "UTC",
      ...(status === undefined ? {} : { account_status: status }),
    });
    const connector = metaConnector(() =>
      Promise.resolve(json({ data: [row("1", 1), row("2", 2), row("3", 101), row("4", 3), row("5")] })),
    );

    const result = await connector.validate(metaDraft());

    expect(result.accounts.map((found) => [found.externalId, found.status, found.statusReason])).toEqual([
      ["act_1", "active", undefined],
      ["act_2", "inactive", "META_ACCOUNT_STATUS_2"],
      ["act_3", "inactive", "META_ACCOUNT_STATUS_101"],
      ["act_4", undefined, undefined],
      ["act_5", undefined, undefined],
    ]);
  });

  it("maps an expired token to a rejection carrying the Meta error code", async () => {
    const connector = metaConnector(() =>
      Promise.resolve(
        json({ error: { message: "Error validating access token", type: "OAuthException", code: 190 } }, 400),
      ),
    );

    await expect(connector.validate(metaDraft())).rejects.toEqual(new CredentialRejectedError("meta", "META_190"));
  });

  it("treats a server error as the platform being unavailable, not as a bad credential", async () => {
    const connector = metaConnector(() => Promise.resolve(json({ error: { message: "oops", code: 2 } }, 500)));

    await expect(connector.validate(metaDraft())).rejects.toBeInstanceOf(PlatformUnavailableError);
  });

  it("treats a network failure as the platform being unavailable", async () => {
    const connector = metaConnector(() => Promise.reject(new TypeError("fetch failed")));

    await expect(connector.validate(metaDraft())).rejects.toBeInstanceOf(PlatformUnavailableError);
  });
});

describe("TiktokConnector", () => {
  function tiktok(answer: (url: string) => unknown): { connector: TiktokConnector; urls: string[] } {
    const urls: string[] = [];
    const fetchImpl: FetchLike = (url) => {
      urls.push(url);
      return Promise.resolve(json(answer(url)));
    };
    return { connector: new TiktokConnector(new TiktokClient({ fetch: fetchImpl })), urls };
  }

  it("exchanges the auth code once, keeps only the token and discovers advertisers", async () => {
    const { connector, urls } = tiktok((url) => {
      if (url.includes("oauth2/access_token")) return { code: 0, data: { access_token: "long-lived", scope: [1] } };
      if (url.includes("oauth2/advertiser/get")) return { code: 0, data: { list: [{ advertiser_id: "7001" }] } };
      return {
        code: 0,
        data: {
          list: [{ advertiser_id: "7001", name: "TT One", currency: "VND", display_timezone: "Asia/Ho_Chi_Minh" }],
        },
      };
    });

    const result = await connector.validate(tiktokDraft());

    expect(result.storedSecret).toEqual({ app_id: "77", app_secret: "tt-secret", access_token: "long-lived" });
    expect(result.accounts).toEqual([
      { externalId: "7001", name: "TT One", currency: "VND", timezone: "Asia/Ho_Chi_Minh" },
    ]);
    expect(urls.filter((url) => url.includes("oauth2/access_token"))).toHaveLength(1);
  });

  it("rejects a token that sees no usable advertiser instead of saving an empty connection", async () => {
    const answer = (advertisers: unknown[], info: unknown[]) => (url: string) => {
      if (url.includes("oauth2/access_token")) return { code: 0, data: { access_token: "t", scope: [] } };
      if (url.includes("oauth2/advertiser/get")) return { code: 0, data: { list: advertisers } };
      return { code: 0, data: { list: info } };
    };
    const none = tiktok(answer([], []));
    const unusable = tiktok(answer([{ advertiser_id: "7001" }], [{ advertiser_id: "7001", name: "No currency" }]));

    await expect(none.connector.validate(tiktokDraft())).rejects.toEqual(
      new CredentialRejectedError("tiktok", "TIKTOK_NO_ADVERTISERS"),
    );
    await expect(unusable.connector.validate(tiktokDraft())).rejects.toEqual(
      new CredentialRejectedError("tiktok", "TIKTOK_NO_ADVERTISERS"),
    );
  });

  it("uses a pasted access token as is, without spending an auth code", async () => {
    const { connector, urls } = tiktok((url) =>
      url.includes("oauth2/advertiser/get")
        ? { code: 0, data: { list: [{ advertiser_id: "7001" }] } }
        : {
            code: 0,
            data: { list: [{ advertiser_id: "7001", name: "TT One", currency: "USD", display_timezone: "UTC" }] },
          },
    );

    const result = await connector.validate({
      provider: "tiktok",
      kind: "access_token",
      label: "TikTok",
      secret: { app_id: "77", app_secret: "tt-secret", access_token: "long-lived" },
    });

    expect(urls.some((url) => url.includes("oauth2/access_token"))).toBe(false);
    expect(result.storedSecret).toEqual({ app_id: "77", app_secret: "tt-secret", access_token: "long-lived" });
    expect(result.accounts).toHaveLength(1);
  });

  it("rejects a revoked pasted access token", async () => {
    const { connector } = tiktok(() => ({ code: 40105, message: "Access token is incorrect or has been revoked." }));

    await expect(
      connector.validate({
        provider: "tiktok",
        kind: "access_token",
        label: "TikTok",
        secret: { app_id: "77", app_secret: "tt-secret", access_token: "dead" },
      }),
    ).rejects.toEqual(new CredentialRejectedError("tiktok", "TIKTOK_TOKEN_REJECTED"));
  });

  it("keeps the TikTok numeric code on an answer it cannot classify", async () => {
    const { connector } = tiktok(() => ({ code: 40100, message: "something we have not measured" }));

    await expect(connector.validate(tiktokDraft())).rejects.toMatchObject({
      provider: "tiktok",
      platformErrorCode: "TIKTOK_40100",
    });
    await expect(connector.validate(tiktokDraft())).rejects.toBeInstanceOf(PlatformUnavailableError);
  });

  it("reads the advertiser status: a disabled advertiser is inactive", async () => {
    const { connector } = tiktok((url) => {
      if (url.includes("oauth2/access_token")) return { code: 0, data: { access_token: "long-lived", scope: [1] } };
      if (url.includes("oauth2/advertiser/get")) {
        return { code: 0, data: { list: [{ advertiser_id: "7001" }, { advertiser_id: "7002" }] } };
      }
      return {
        code: 0,
        data: {
          list: [
            { advertiser_id: "7001", name: "On", currency: "VND", display_timezone: "UTC", status: "STATUS_ENABLE" },
            { advertiser_id: "7002", name: "Off", currency: "VND", display_timezone: "UTC", status: "STATUS_DISABLE" },
          ],
        },
      };
    });

    const result = await connector.validate(tiktokDraft());

    expect(result.accounts.map((found) => [found.externalId, found.status, found.statusReason])).toEqual([
      ["7001", "active", undefined],
      ["7002", "inactive", "TIKTOK_STATUS_DISABLE"],
    ]);
  });

  it("rejects a bad auth code with the TikTok failure reason", async () => {
    const { connector } = tiktok(() => ({
      code: 40002,
      message: "The value: the input data is invalid for the associated parameter.",
    }));

    await expect(connector.validate(tiktokDraft())).rejects.toEqual(
      new CredentialRejectedError("tiktok", "TIKTOK_AUTH_CODE_REJECTED"),
    );
  });

  it("rejects a wrong app secret found at advertiser/get", async () => {
    const { connector } = tiktok((url) =>
      url.includes("oauth2/access_token")
        ? { code: 0, data: { access_token: "t", scope: [] } }
        : { code: 40000, message: "The secret is inconsistent with the app_id's secret" },
    );

    await expect(connector.validate(tiktokDraft())).rejects.toBeInstanceOf(CredentialRejectedError);
  });
});
