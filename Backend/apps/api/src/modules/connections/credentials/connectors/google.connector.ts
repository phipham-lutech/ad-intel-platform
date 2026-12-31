import { GooglePlatformError, listGoogleAdAccounts, nonBlank, normalizeCustomerId } from "@adintel/platform-clients";
import { z } from "zod";

import { guarded } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { GoogleAdsClient, ServiceAccountKey } from "@adintel/platform-clients";

const ORGANIZATION = "adintel";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

const keyFileSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  token_uri: z.string().min(1).optional(),
});

export function parseServiceAccountKey(json: string): ServiceAccountKey {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new GooglePlatformError("GOOGLE_KEY_INVALID");
  }
  const parsed = keyFileSchema.safeParse(raw);
  if (!parsed.success) throw new GooglePlatformError("GOOGLE_KEY_INVALID");
  return {
    clientEmail: parsed.data.client_email,
    privateKey: parsed.data.private_key,
    tokenUri: parsed.data.token_uri ?? DEFAULT_TOKEN_URI,
  };
}

export type GoogleClientFactory = (developerToken: string | undefined) => GoogleAdsClient;

// Validation signs in with the service account, finds the MCC the service account was added to directly (the typed MCC
// may be a sub-MCC), and reads the manager (MCC) tree under the typed MCC, which doubles as discovery.
export class GoogleConnector implements PlatformConnector {
  constructor(private readonly clientFor: GoogleClientFactory) {}

  validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const secret = draft.secret;
    const json = secret.service_account_json ?? "";
    const developerToken = nonBlank(secret.developer_token);
    return guarded("google", async () => {
      const key = parseServiceAccountKey(json);
      const mcc = normalizeCustomerId(secret.login_customer_id ?? "");
      if (mcc === null) throw new GooglePlatformError("GOOGLE_MCC_NOT_ACCESSIBLE");
      const ads = this.clientFor(developerToken);
      const login = await ads.resolveLoginCustomerId(ORGANIZATION, key, mcc);
      const { accounts } = await listGoogleAdAccounts(ads, {
        organizationId: ORGANIZATION,
        key,
        managerCustomerId: mcc,
        loginCustomerId: login,
      });
      return {
        storedSecret: {
          service_account_json: json,
          login_customer_id: login,
          ...(developerToken === undefined ? {} : { developer_token: developerToken }),
        },
        meta: { login_customer_id: login, manager_customer_id: mcc, client_email: key.clientEmail },
        accounts,
      };
    });
  }
}
