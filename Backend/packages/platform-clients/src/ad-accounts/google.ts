import { z } from "zod";

import { type AdAccountListing, type ListedAdAccount, nonBlank, readStatus, usableAccount } from "./listing";
import {
  GOOGLE_TREE_MAX_LEVEL,
  type GoogleAdsClient,
  GooglePlatformError,
  normalizeCustomerId,
  type ServiceAccountKey,
} from "../google";

// UNVERIFIED(SPK-001): customer_client resource names follow the Google Ads API docs; the depth cap follows
// ads-management
const CUSTOMER_CLIENT_QUERY =
  "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, " +
  "customer_client.time_zone, customer_client.manager, customer_client.status, customer_client.level " +
  `FROM customer_client WHERE customer_client.level <= ${String(GOOGLE_TREE_MAX_LEVEL)}`;

// customer_client.status: a canceled, suspended or closed customer serves nothing.
const GOOGLE_STATUS = { active: ["ENABLED"], inactive: ["CANCELED", "SUSPENDED", "CLOSED"] } as const;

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

export interface GoogleListingRequest {
  readonly organizationId: string;
  readonly key: ServiceAccountKey;
  // The MCC whose tree is read, and the MCC the service account was added to directly (often the same one).
  readonly managerCustomerId: string;
  readonly loginCustomerId: string;
}

export async function listGoogleAdAccounts(
  ads: Pick<GoogleAdsClient, "search">,
  request: GoogleListingRequest,
): Promise<AdAccountListing> {
  const rows = await ads.search(request.organizationId, request.key, {
    customerId: request.managerCustomerId,
    loginCustomerId: request.loginCustomerId,
    query: CUSTOMER_CLIENT_QUERY,
    onRefusal: "GOOGLE_MCC_NOT_ACCESSIBLE",
  });
  const listed: ListedAdAccount[] = [];
  for (const row of rows) {
    const parsed = customerClientSchema.safeParse(row);
    if (!parsed.success) throw new GooglePlatformError("GOOGLE_UNAVAILABLE");
    const client = parsed.data.customerClient;
    const id = normalizeCustomerId(String(client.id));
    if (id === null || client.manager === true) continue;
    listed.push({
      externalId: id,
      name: nonBlank(client.descriptiveName) ?? id,
      currency: (client.currencyCode ?? "").toUpperCase(),
      timezone: client.timeZone ?? "",
      ...readStatus("GOOGLE_STATUS", client.status, GOOGLE_STATUS),
    });
  }
  const accounts = listed.filter(usableAccount);
  if (accounts.length === 0) throw new GooglePlatformError("GOOGLE_MCC_EMPTY");
  return { accounts, listedIds: listed.map((account) => account.externalId) };
}
