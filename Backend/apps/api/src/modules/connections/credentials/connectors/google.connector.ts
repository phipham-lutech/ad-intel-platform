import { GOOGLE_TREE_MAX_LEVEL, GooglePlatformError, normalizeCustomerId } from "@adintel/platform-clients";
import { z } from "zod";

import { guarded, nonBlank, readStatus, usableAccount } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { DiscoveredAccount, PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { GoogleAdsClient, ServiceAccountKey } from "@adintel/platform-clients";

const ORGANIZATION = "adintel";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

// UNVERIFIED(SPK-001): customer_client resource names follow the Google Ads API docs; the depth cap follows
// ads-management
const CUSTOMER_CLIENT_QUERY =
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, " +
  "customer_client.time_zone, customer_client.manager, customer_client.status, customer_client.level " +
  `FROM customer_client WHERE customer_client.level <= ${String(GOOGLE_TREE_MAX_LEVEL)}`;

// customer_client.status: a canceled, suspended or closed customer serves nothing.
const GOOGLE_STATUS = { active: ["ENABLED"], inactive: ["CANCELED", "SUSPENDED", "CLOSED"] } as const;

const keyFileSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  token_uri: z.string().min(1).optional(),
});

const customerClientSchema = z.object({
  customerClient: z.object({
    id: z.union([z.string(), z.number()]),
    descriptiveName: z.string().optional(),
    currencyCode: z.string().optional(),
    timeZone: z.string().optional(),
    manager: z.boolean().optional(),
    status: z.string().optional(),
  }),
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
      const rows = await ads.search(ORGANIZATION, key, {
        customerId: mcc,
        loginCustomerId: login,
        query: CUSTOMER_CLIENT_QUERY,
        onRefusal: "GOOGLE_MCC_NOT_ACCESSIBLE",
      });
      const accounts: DiscoveredAccount[] = [];
      for (const row of rows) {
        const parsed = customerClientSchema.safeParse(row);
        if (!parsed.success) throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
        const client = parsed.data.customerClient;
        const id = normalizeCustomerId(String(client.id));
        if (id === null || client.manager === true) continue;
        accounts.push({
          externalId: id,
          name: nonBlank(client.descriptiveName) ?? id,
          currency: (client.currencyCode ?? "").toUpperCase(),
          timezone: client.timeZone ?? "",
          ...readStatus("GOOGLE_STATUS", client.status, GOOGLE_STATUS),
        });
      }
      const usable = accounts.filter(usableAccount);
      if (usable.length === 0) throw new GooglePlatformError("GOOGLE_MCC_EMPTY");
      return {
        storedSecret: {
          service_account_json: json,
          login_customer_id: login,
          ...(developerToken === undefined ? {} : { developer_token: developerToken }),
        },
        meta: { login_customer_id: login, manager_customer_id: mcc, client_email: key.clientEmail },
        accounts: usable,
      };
    });
  }
}
