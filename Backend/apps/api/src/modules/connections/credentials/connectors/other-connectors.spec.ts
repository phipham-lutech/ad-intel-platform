import { AdjustPlatformError, GooglePlatformError } from "@adintel/platform-clients";

import { AdjustConnector } from "./adjust.connector";
import { AdsManagementConnector } from "./ads-management.connector";
import { GoogleConnector, parseServiceAccountKey } from "./google.connector";
import { CredentialRejectedError, PlatformUnavailableError } from "../../connections.errors";

import type { CredentialDraft } from "../../connections.schemas";
import type { AdjustClient, FetchLike, GoogleAdsClient } from "@adintel/platform-clients";

const KEY_JSON = JSON.stringify({ client_email: "reader@proj.iam.gserviceaccount.com", private_key: "PEM" });

function googleDraft(overrides: Record<string, string> = {}): CredentialDraft {
  return {
    provider: "google",
    kind: "service_account",
    label: "MCC",
    secret: { service_account_json: KEY_JSON, login_customer_id: "123-456-7890", ...overrides },
  };
}

function adjustDraft(secret: Record<string, string>): CredentialDraft {
  return { provider: "adjust", kind: "api_token", label: "Adjust", secret };
}

function adsDraft(baseUrl: string): CredentialDraft {
  return {
    provider: "ads_management",
    kind: "api_key",
    label: "Ads Management",
    secret: { base_url: baseUrl, api_key: "key-123" },
  };
}

describe("GoogleConnector", () => {
  function connector(search: jest.Mock): { connector: GoogleConnector; developerTokens: (string | undefined)[] } {
    const developerTokens: (string | undefined)[] = [];
    const clientFor = (developerToken: string | undefined): GoogleAdsClient => {
      developerTokens.push(developerToken);
      return { search } as unknown as GoogleAdsClient;
    };
    return { connector: new GoogleConnector(clientFor), developerTokens };
  }

  it("reads the manager tree under the MCC and keeps only client accounts", async () => {
    const search = jest.fn().mockResolvedValue([
      {
        customerClient: {
          id: "1111111111",
          descriptiveName: "Client A",
          currencyCode: "USD",
          timeZone: "Asia/Ho_Chi_Minh",
        },
      },
      {
        customerClient: {
          id: 2222222222,
          manager: true,
          descriptiveName: "Sub MCC",
          currencyCode: "USD",
          timeZone: "UTC",
        },
      },
      { customerClient: { id: "3333333333", currencyCode: "EUR", timeZone: "Europe/Paris" } },
    ]);
    const { connector: google, developerTokens } = connector(search);

    const result = await google.validate(googleDraft({ developer_token: "dev-tok" }));

    expect(result.accounts).toEqual([
      { externalId: "1111111111", name: "Client A", currency: "USD", timezone: "Asia/Ho_Chi_Minh" },
      { externalId: "3333333333", name: "3333333333", currency: "EUR", timezone: "Europe/Paris" },
    ]);
    expect(result.storedSecret).toEqual({
      service_account_json: KEY_JSON,
      login_customer_id: "1234567890",
      developer_token: "dev-tok",
    });
    expect(result.meta).toEqual({
      login_customer_id: "1234567890",
      client_email: "reader@proj.iam.gserviceaccount.com",
    });
    expect(developerTokens).toEqual(["dev-tok"]);
    expect(search).toHaveBeenCalledWith(
      "adintel",
      expect.objectContaining({ clientEmail: "reader@proj.iam.gserviceaccount.com" }),
      expect.objectContaining({ customerId: "1234567890", loginCustomerId: "1234567890" }),
    );
  });

  it("rejects a malformed key file and a malformed MCC id without calling Google", async () => {
    const search = jest.fn();
    const { connector: google } = connector(search);

    await expect(google.validate(googleDraft({ service_account_json: "not json" }))).rejects.toEqual(
      new CredentialRejectedError("google", "GOOGLE_KEY_INVALID"),
    );
    await expect(google.validate(googleDraft({ login_customer_id: "12" }))).rejects.toEqual(
      new CredentialRejectedError("google", "GOOGLE_MCC_NOT_ACCESSIBLE"),
    );
    expect(search).not.toHaveBeenCalled();
  });

  it("maps Google refusals to a rejection and outages to unavailable", async () => {
    const refused = connector(jest.fn().mockRejectedValue(new GooglePlatformError("GOOGLE_KEY_REJECTED")));
    const down = connector(jest.fn().mockRejectedValue(new GooglePlatformError("GOOGLE_UNAVAILABLE")));

    await expect(refused.connector.validate(googleDraft())).rejects.toEqual(
      new CredentialRejectedError("google", "GOOGLE_KEY_REJECTED"),
    );
    await expect(down.connector.validate(googleDraft())).rejects.toBeInstanceOf(PlatformUnavailableError);
  });

  it("reads client_email, private_key and an optional token_uri from the key file", () => {
    expect(parseServiceAccountKey(KEY_JSON)).toEqual({
      clientEmail: "reader@proj.iam.gserviceaccount.com",
      privateKey: "PEM",
      tokenUri: "https://oauth2.googleapis.com/token",
    });
    expect(() => parseServiceAccountKey("{}")).toThrow(GooglePlatformError);
  });
});

describe("AdjustConnector", () => {
  const now = (): Date => new Date("2026-12-14T08:00:00.000Z");

  function adjust(fetchReport: jest.Mock, known: string[] = []): AdjustConnector {
    return new AdjustConnector({
      client: { fetchReport } as unknown as AdjustClient,
      knownAppTokens: () => Promise.resolve(known),
      now,
    });
  }

  it("proves the token with a one-day report for the typed app token", async () => {
    const fetchReport = jest.fn().mockResolvedValue([]);

    const result = await adjust(fetchReport).validate(adjustDraft({ api_token: "tok", app_token: "app1" }));

    expect(fetchReport).toHaveBeenCalledWith("tok", {
      appTokens: ["app1"],
      fromDay: "2026-12-13",
      toDay: "2026-12-13",
      cohortDays: [],
    });
    expect(result).toEqual({ storedSecret: { api_token: "tok" }, meta: {}, accounts: [] });
  });

  it("falls back to a mapped app token and asks for one when there is none", async () => {
    const fetchReport = jest.fn().mockResolvedValue([]);

    await adjust(fetchReport, ["mapped1"]).validate(adjustDraft({ api_token: "tok" }));
    expect(fetchReport).toHaveBeenCalledWith("tok", expect.objectContaining({ appTokens: ["mapped1"] }));
    await expect(adjust(fetchReport).validate(adjustDraft({ api_token: "tok" }))).rejects.toMatchObject({
      response: { code: "VALIDATION_FAILED", params: { field: "secret.app_token" } },
    });
  });

  it("maps a rejected token to a rejection and an outage to unavailable", async () => {
    const rejected = adjust(jest.fn().mockRejectedValue(new AdjustPlatformError("ADJUST_TOKEN_REJECTED")));
    const down = adjust(jest.fn().mockRejectedValue(new AdjustPlatformError("ADJUST_UNAVAILABLE")));
    const draft = adjustDraft({ api_token: "tok", app_token: "a" });

    await expect(rejected.validate(draft)).rejects.toEqual(
      new CredentialRejectedError("adjust", "ADJUST_TOKEN_REJECTED"),
    );
    await expect(down.validate(draft)).rejects.toBeInstanceOf(PlatformUnavailableError);
  });
});

describe("AdsManagementConnector", () => {
  function connector(status: number | Error): { connector: AdsManagementConnector; calls: [string, RequestInit][] } {
    const calls: [string, RequestInit][] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push([url, init ?? {}]);
      return status instanceof Error ? Promise.reject(status) : Promise.resolve(new Response("{}", { status }));
    };
    return { connector: new AdsManagementConnector(fetchImpl), calls };
  }

  it("reads one page of /internal/v1/creatives with the key and stores the cleaned URL", async () => {
    const { connector: ads, calls } = connector(200);

    const result = await ads.validate(adsDraft("https://ads.example.com/"));

    expect(calls[0]?.[0]).toBe("https://ads.example.com/internal/v1/creatives?limit=1");
    expect(calls[0]?.[1].headers).toMatchObject({ "X-API-Key": "key-123" });
    expect(result.storedSecret).toEqual({ base_url: "https://ads.example.com", api_key: "key-123" });
    expect(result.meta).toEqual({ base_url: "https://ads.example.com" });
  });

  it("rejects a refused key, and reports other failures as unavailable", async () => {
    await expect(connector(401).connector.validate(adsDraft("https://a.example"))).rejects.toEqual(
      new CredentialRejectedError("ads_management", "HTTP_401"),
    );
    await expect(connector(503).connector.validate(adsDraft("https://a.example"))).rejects.toBeInstanceOf(
      PlatformUnavailableError,
    );
    await expect(
      connector(new TypeError("fetch failed")).connector.validate(adsDraft("https://a.example")),
    ).rejects.toBeInstanceOf(PlatformUnavailableError);
  });

  it("refuses a base URL that is not http(s) or carries a login", async () => {
    const { connector: ads, calls } = connector(200);

    for (const bad of ["ftp://a.example", "not a url", "https://user:pw@a.example"]) {
      await expect(ads.validate(adsDraft(bad))).rejects.toMatchObject({
        response: { code: "VALIDATION_FAILED", params: { field: "secret.base_url" } },
      });
    }
    expect(calls).toHaveLength(0);
  });
});
