import { GooglePlatformError, type GoogleAdsClient, type ServiceAccountKey } from "@adintel/platform-clients";

import { GoogleCredentialError, GoogleRequestError } from "./errors";
import { TOKEN_REJECTED } from "./search";

const HTTP_UNAUTHORIZED = 401;

export type KeyVerdict = "accepted" | "rejected" | "unknown";

// Lists the customers the key can reach. The call names no Ad Account, so only the key itself can make it fail with a
// 401. Google refusing to give a token for the key throws GOOGLE_KEY_REJECTED.
export async function checkKey(
  client: GoogleAdsClient,
  credentialId: string,
  key: ServiceAccountKey,
): Promise<KeyVerdict> {
  const result = await client.call(credentialId, key, {
    method: "GET",
    path: "customers:listAccessibleCustomers",
  });
  if (result.ok) return "accepted";
  return result.status === HTTP_UNAUTHORIZED ? "rejected" : "unknown";
}

// Google also answers 401 for one Ad Account it cannot find (CUSTOMER_NOT_FOUND). Every Ad Account of the credential
// stops when it is marked, so a 401 only counts against the key once a call without an Ad Account is refused as well.
export async function confirmRefusal(
  error: unknown,
  target: { client: GoogleAdsClient; credentialId: string; key: ServiceAccountKey },
): Promise<unknown> {
  if (!(error instanceof GoogleCredentialError) || error.code !== TOKEN_REJECTED) return error;
  const verdict = await checkKey(target.client, target.credentialId, target.key);
  if (verdict === "accepted") return new GoogleRequestError("access_denied", HTTP_UNAUTHORIZED, error.detail);
  return verdict === "rejected" ? error : new GooglePlatformError("GOOGLE_UNAVAILABLE");
}
