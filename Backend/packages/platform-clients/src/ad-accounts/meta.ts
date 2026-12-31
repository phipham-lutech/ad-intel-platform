import { z } from "zod";

import { type AdAccountListing, type ListedAdAccount, nonBlank, readStatus, usableAccount } from "./listing";
import { type GraphGetter, type MetaCredential, paginate } from "../meta";

const MAX_PAGES = 50;

// UNVERIFIED(SPK-003): Meta ad account field names (id, name, currency, timezone_name) follow the Marketing API docs
const AD_ACCOUNT_FIELDS = ["id", "account_id", "name", "currency", "timezone_name", "account_status"] as const;

// UNVERIFIED(SPK-003): account_status codes follow the Marketing API docs: 1 ACTIVE, 2 DISABLED, 100 PENDING_CLOSURE,
// 101 CLOSED. UNSETTLED, PENDING_RISK_REVIEW and the grace period still serve their data, so they are left unknown.
const META_STATUS = { active: [1, 201], inactive: [2, 100, 101, 202] } as const;

const adAccountSchema = z.object({
  id: z.string().min(1),
  account_id: z.string().min(1).optional(),
  name: z.string().optional(),
  currency: z.string().optional(),
  timezone_name: z.string().optional(),
  account_status: z.number().int().optional(),
});

// Truncation throws, because a cut list would hand accounts to the wrong connection later and mark the rest as gone.
export async function listMetaAdAccounts(graph: GraphGetter, credential: MetaCredential): Promise<AdAccountListing> {
  const rows = await paginate(graph, {
    path: "me/adaccounts",
    fields: AD_ACCOUNT_FIELDS,
    item: adAccountSchema,
    credential,
    maxPages: MAX_PAGES,
    onTruncate: "throw",
  });
  const listed: ListedAdAccount[] = rows.map((row) => ({
    externalId: row.id.startsWith("act_") ? row.id : `act_${row.account_id ?? row.id}`,
    name: nonBlank(row.name) ?? row.id,
    currency: (row.currency ?? "").toUpperCase(),
    timezone: row.timezone_name ?? "",
    ...readStatus("META_ACCOUNT_STATUS", row.account_status, META_STATUS),
  }));
  return { accounts: listed.filter(usableAccount), listedIds: listed.map((account) => account.externalId) };
}
