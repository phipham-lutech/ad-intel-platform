import { randomBytes } from "node:crypto";

import { SecretCipher, type FetchLike } from "@adintel/platform-clients";

import { createAccountSources } from "./account-sources";
import { jsonResponse, SECRET_PLAIN, TOKEN_URI } from "../pullers/google/testing/fake-google";
import { currentCredentialId } from "../runtime/credential-requests";

import type { AccountListing, DiscoveryCredential } from "./types";

const encryptionKey = randomBytes(32).toString("base64");
const cipher = new SecretCipher(encryptionKey);

const SECRETS = {
  google: SECRET_PLAIN,
  meta: JSON.stringify({ access_token: "meta-token", app_secret: "meta-app-secret" }),
  tiktok: JSON.stringify({ app_id: "77", app_secret: "tiktok-app-secret", access_token: "tiktok-token" }),
};
type Platform = keyof typeof SECRETS;
const PLATFORMS: readonly Platform[] = ["google", "meta", "tiktok"];

function credential(platform: Platform, init: { secret?: string; meta?: object } = {}): DiscoveryCredential {
  return {
    id: "credential-1",
    platform,
    kind: "token",
    secretEnc: cipher.encrypt(init.secret ?? SECRETS[platform]),
    meta: { app_id: "app-1", login_customer_id: "1112223333", manager_customer_id: "4445556666", ...init.meta },
  };
}

interface Sent {
  url: string;
  headers: Record<string, string>;
  credentialId: string | null;
}

function sourcesWith(answer: (url: string) => Response): {
  list: (stored: DiscoveryCredential) => Promise<AccountListing>;
  sent: Sent[];
} {
  const sent: Sent[] = [];
  const send: FetchLike = (url, init) => {
    sent.push({ url, headers: { ...(init?.headers as Record<string, string>) }, credentialId: currentCredentialId() });
    return Promise.resolve(
      url === TOKEN_URI ? jsonResponse(200, { access_token: "google-token", expires_in: 3600 }) : answer(url),
    );
  };
  const sources = createAccountSources({ encryptionKey, fetch: send });
  return {
    sent,
    list: async (stored) => {
      const source = sources[stored.platform];
      if (source === undefined) throw new Error("no source");
      return source.listAccounts(stored, { lookbackDays: 7 });
    },
  };
}

const googleRow = (id: string, status: string, manager = false): object => ({
  customerClient: { id, descriptiveName: `G ${id}`, currencyCode: "USD", timeZone: "Asia/Bangkok", manager, status },
});

const ANSWERS: Readonly<Record<Platform, (url: string) => Response>> = {
  google: () =>
    jsonResponse(200, {
      results: [
        googleRow("4445556666", "ENABLED", true),
        googleRow("1000000001", "ENABLED"),
        googleRow("1000000002", "SUSPENDED"),
      ],
    }),
  meta: () =>
    jsonResponse(200, {
      data: [
        { id: "act_1", name: "M 1", currency: "USD", timezone_name: "Asia/Bangkok", account_status: 1 },
        { id: "act_2", name: "M 2", currency: "USD", timezone_name: "Asia/Bangkok", account_status: 2 },
        { id: "act_3", name: "M 3", account_status: 1 },
      ],
    }),
  tiktok: (url) =>
    url.includes("oauth2/advertiser/get/")
      ? jsonResponse(200, { code: 0, data: { list: [{ advertiser_id: "71" }, { advertiser_id: "72" }] } })
      : jsonResponse(200, {
          code: 0,
          data: {
            list: [
              {
                advertiser_id: "71",
                name: "T",
                currency: "USD",
                display_timezone: "Etc/UTC",
                status: "STATUS_DISABLE",
              },
            ],
          },
        }),
};

describe("createAccountSources", () => {
  it.each([
    [
      "google",
      [
        ["1000000001", "active", undefined],
        ["1000000002", "inactive", "GOOGLE_STATUS_SUSPENDED"],
      ],
      ["1000000001", "1000000002"],
    ],
    [
      "meta",
      [
        ["act_1", "active", undefined],
        ["act_2", "inactive", "META_ACCOUNT_STATUS_2"],
      ],
      ["act_1", "act_2", "act_3"],
    ],
    ["tiktok", [["71", "inactive", "TIKTOK_STATUS_DISABLE"]], ["71", "72"]],
  ] as const)("reads the accounts of a %s credential and their status", async (platform, read, listedIds) => {
    const { list, sent } = sourcesWith(ANSWERS[platform]);

    const listing = await list(credential(platform));

    expect(listing.accounts.map((account) => [account.externalId, account.status, account.statusReason])).toEqual(read);
    expect(listing.accounts.every((account) => account.recentSpend === null)).toBe(true);
    expect(listing).toMatchObject({ listedIds, exact: true });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((request) => request.credentialId === "credential-1")).toBe(true);
  });

  it("reads the tree of the typed MCC through the stored login MCC with one Google Ads call", async () => {
    const { list, sent } = sourcesWith(ANSWERS.google);
    const secret = JSON.stringify({ ...(JSON.parse(SECRET_PLAIN) as object), login_customer_id: "1112223333" });
    await list(credential("google", { secret }));

    const calls = sent.filter((request) => request.url !== TOKEN_URI);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("customers/4445556666/");
    expect(calls[0]?.headers).toMatchObject({ "login-customer-id": "1112223333" });
  });

  it("does not take the tree of the login MCC for the credential when no other MCC is stored", async () => {
    const { list } = sourcesWith(ANSWERS.google);
    const listing = await list(credential("google", { meta: { manager_customer_id: undefined } }));
    expect(listing.exact).toBe(false);
  });

  it.each(PLATFORMS)("fails on a %s answer that is not a list", async (platform) => {
    const { list } = sourcesWith(() => jsonResponse(400, { error: { code: 190, message: "expired" } }));
    await expect(list(credential(platform))).rejects.toThrow();
  });

  it.each(PLATFORMS)("names no value of a %s secret it cannot use", async (platform) => {
    const { list, sent } = sourcesWith(() => jsonResponse(200, {}));
    const failure = await list(credential(platform, { secret: '{"other":"hidden-value"}' })).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain("hidden-value");
    expect(sent).toEqual([]);
  });
});
