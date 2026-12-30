import {
  AdjustClient,
  GoogleAdsClient,
  GoogleTokenProvider,
  GraphApiClient,
  SecretCipher,
  TiktokClient,
  type FetchLike,
} from "@adintel/platform-clients";
import { z } from "zod";

import { readGoogleAccess } from "../pullers/google/credential";
import { checkKey } from "../pullers/google/key-check";
import { openMetaSecret } from "../pullers/meta/sql-ports";
import { asCredential } from "../runtime/credential-requests";

import type { CredentialProbe } from "./recover";
import type { FailedCredential, ProbedPlatform } from "./store";

const tiktokSecret = z.object({
  app_id: z.string().min(1),
  app_secret: z.string().min(1),
  access_token: z.string().min(1),
});
const adjustSecret = z.object({ api_token: z.string().min(1) });

// The message never carries the decrypted text or a zod issue, which may echo a value.
function openSecret<T>(schema: z.ZodType<T>, plain: string): T {
  let value: unknown;
  try {
    value = JSON.parse(plain);
  } catch {
    value = null;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error("the stored secret lacks a field the check needs");
  return parsed.data;
}

export interface ProbeOptions {
  encryptionKey: string;
  fetch?: FetchLike;
}

// The cheapest read of each platform that needs the whole credential and names no Ad Account, so one account that lost
// access cannot fail it.
export function createCredentialProbe(options: ProbeOptions): CredentialProbe {
  const cipher = new SecretCipher(options.encryptionKey);
  const decrypt = (stored: string): string => cipher.decrypt(stored);
  const send: FetchLike = options.fetch ?? fetch;
  // The next tick is the retry.
  const graph = new GraphApiClient({ fetch: send, options: { maxRetries: 0 } });
  const tiktok = new TiktokClient({ fetch: send });
  const adjust = new AdjustClient({ fetch: send });

  const probes: Readonly<Record<ProbedPlatform, (credential: FailedCredential) => Promise<void>>> = {
    meta: async ({ secretEnc, meta }) => {
      await graph.get("me/adaccounts", { fields: "id", limit: "1" }, openMetaSecret(decrypt, secretEnc, meta));
    },
    google: async ({ id, secretEnc, meta }) => {
      const access = readGoogleAccess({ id, status: "error", secretEnc, meta }, cipher);
      const client = new GoogleAdsClient({
        // A provider of its own, so the key is proven by a new token and not by a cached one.
        tokens: new GoogleTokenProvider(send),
        fetch: send,
        ...(access.developerToken === null ? {} : { developerToken: access.developerToken }),
      });
      const verdict = await checkKey(client, id, access.key);
      if (verdict !== "accepted") throw new Error(`Google answered the key check with: ${verdict}`);
    },
    tiktok: async ({ secretEnc }) => {
      const secret = openSecret(tiktokSecret, decrypt(secretEnc));
      await tiktok.read(
        "oauth2/advertiser/get/",
        { app_id: secret.app_id, secret: secret.app_secret },
        secret.access_token,
      );
    },
    adjust: async ({ secretEnc }) => {
      await adjust.verifyToken(openSecret(adjustSecret, decrypt(secretEnc)).api_token);
    },
  };
  return (credential) => asCredential(credential.id, () => probes[credential.platform](credential));
}
