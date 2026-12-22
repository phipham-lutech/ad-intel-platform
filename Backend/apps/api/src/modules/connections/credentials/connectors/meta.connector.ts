import { paginate } from "@adintel/platform-clients";
import { z } from "zod";

import { guarded, nonBlank, readStatus, usableAccount } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { DiscoveredAccount, PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { GraphGetter } from "@adintel/platform-clients";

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

// Listing the ad accounts the token manages is both the validity check and the discovery: a token Meta rejects fails
// the first page. Truncation throws, because a cut list would hand accounts to the wrong connection later.
export class MetaConnector implements PlatformConnector {
  constructor(private readonly graph: GraphGetter) {}

  validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const secret = draft.secret;
    const accessToken = secret.access_token ?? "";
    const appId = secret.app_id ?? "";
    const appSecret = secret.app_secret ?? "";
    return guarded("meta", async () => {
      const rows = await paginate(this.graph, {
        path: "me/adaccounts",
        fields: AD_ACCOUNT_FIELDS,
        item: adAccountSchema,
        credential: { token: accessToken, appId, appSecret },
        maxPages: MAX_PAGES,
        onTruncate: "throw",
      });
      const accounts: DiscoveredAccount[] = rows.map((row) => ({
        externalId: row.id.startsWith("act_") ? row.id : `act_${row.account_id ?? row.id}`,
        name: nonBlank(row.name) ?? row.id,
        currency: (row.currency ?? "").toUpperCase(),
        timezone: row.timezone_name ?? "",
        ...readStatus("META_ACCOUNT_STATUS", row.account_status, META_STATUS),
      }));
      return {
        storedSecret: { access_token: accessToken, app_id: appId, app_secret: appSecret },
        meta: { app_id: appId },
        accounts: accounts.filter(usableAccount),
      };
    });
  }
}
