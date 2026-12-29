import { randomBytes } from "node:crypto";

import { SecretCipher, type FetchLike } from "@adintel/platform-clients";

import { createCredentialProbe } from "./probes";
import { jsonResponse, SECRET_PLAIN, TOKEN_URI } from "../pullers/google/testing/fake-google";

import type { FailedCredential, ProbedPlatform } from "./store";

const encryptionKey = randomBytes(32).toString("base64");
const cipher = new SecretCipher(encryptionKey);

const SECRETS: Readonly<Record<ProbedPlatform, string>> = {
  google: SECRET_PLAIN,
  meta: JSON.stringify({ access_token: "meta-token", app_secret: "meta-app-secret" }),
  tiktok: JSON.stringify({ app_id: "77", app_secret: "tiktok-app-secret", access_token: "tiktok-token" }),
  adjust: JSON.stringify({ api_token: "adjust-token" }),
};

const credential = (platform: ProbedPlatform, secret = SECRETS[platform]): FailedCredential => ({
  id: "credential-1",
  platform,
  secretEnc: cipher.encrypt(secret),
  meta: { app_id: "app-1" },
  errorCode: null,
});

function probeWith(answer: () => Response): { probe: (c: FailedCredential) => Promise<void>; urls: string[] } {
  const urls: string[] = [];
  const send: FetchLike = (url) => {
    urls.push(url);
    return Promise.resolve(
      url === TOKEN_URI ? jsonResponse(200, { access_token: "google-token", expires_in: 3600 }) : answer(),
    );
  };
  return { probe: createCredentialProbe({ encryptionKey, fetch: send }), urls };
}

const ACCEPTED: Readonly<Record<ProbedPlatform, unknown>> = {
  google: { resourceNames: [] },
  meta: { data: [] },
  tiktok: { code: 0, data: { list: [] } },
  adjust: { apps: [] },
};

const REFUSED: Readonly<Record<ProbedPlatform, () => Response>> = {
  google: () => jsonResponse(401, { error: { status: "UNAUTHENTICATED" } }),
  meta: () => jsonResponse(400, { error: { code: 190, message: "expired", type: "OAuthException" } }),
  tiktok: () => jsonResponse(200, { code: 40105, message: "Access token is incorrect or has been revoked." }),
  adjust: () => jsonResponse(401, {}),
};

const PATHS: readonly [ProbedPlatform, string][] = [
  ["google", "customers:listAccessibleCustomers"],
  ["meta", "me/adaccounts"],
  ["tiktok", "oauth2/advertiser/get/"],
  ["adjust", "required_filters=apps"],
];

describe("createCredentialProbe", () => {
  it.each(PATHS)("accepts a %s credential the platform answers", async (platform, path) => {
    const { probe, urls } = probeWith(() => jsonResponse(200, ACCEPTED[platform]));
    await expect(probe(credential(platform))).resolves.toBeUndefined();
    expect(urls.at(-1)).toContain(path);
  });

  it.each(PATHS)("refuses a %s credential the platform refuses", async (platform) => {
    await expect(probeWith(REFUSED[platform]).probe(credential(platform))).rejects.toThrow();
  });

  it.each(PATHS)("does not take a %s outage for an accepted credential", async (platform) => {
    await expect(probeWith(() => jsonResponse(503, {})).probe(credential(platform))).rejects.toThrow();
  });

  it.each(PATHS)("names no value of a %s secret it cannot use", async (platform) => {
    const { probe, urls } = probeWith(() => jsonResponse(200, {}));
    const failure = await probe(credential(platform, '{"other":"hidden-value"}')).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain("hidden-value");
    expect(urls).toEqual([]);
  });
});
