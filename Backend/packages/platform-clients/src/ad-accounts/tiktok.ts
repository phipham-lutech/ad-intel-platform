import { z } from "zod";

import { type AdAccountListing, type ListedAdAccount, nonBlank, readStatus, usableAccount } from "./listing";
import { type TiktokAppCredentials, type TiktokClient, TiktokPlatformError } from "../tiktok";

const INFO_BATCH_SIZE = 100;

// UNVERIFIED(SPK-003): TikTok advertiser/info field names (name, currency, display_timezone) follow ads-management
const INFO_FIELDS = ["advertiser_id", "name", "currency", "display_timezone", "status"] as const;

// UNVERIFIED(SPK-003): advertiser status values follow the Business API docs. Accounts still in review or waiting for
// a contract are left unknown; only a disabled or rejected account is inactive.
const TIKTOK_STATUS = {
  active: ["STATUS_ENABLE"],
  inactive: ["STATUS_DISABLE", "STATUS_CONFIRM_FAIL", "STATUS_CONFIRM_FAIL_END"],
} as const;

const listedSchema = z.object({ list: z.array(z.object({ advertiser_id: z.string().min(1) })) });
const infoPageSchema = z.object({ list: z.array(z.unknown()) });
const infoRowSchema = z.object({
  advertiser_id: z.string().min(1),
  name: z.string().nullish(),
  currency: z.string().nullish(),
  display_timezone: z.string().nullish(),
  status: z.string().nullish(),
});

function unusable(): TiktokPlatformError {
  return new TiktokPlatformError("TIKTOK_UNAVAILABLE");
}

// advertiser/get names the advertisers and also checks the app secret and the token; advertiser/info describes them.
export async function listTiktokAdAccounts(
  client: Pick<TiktokClient, "read">,
  app: TiktokAppCredentials,
  accessToken: string,
): Promise<AdAccountListing> {
  const listed = listedSchema.safeParse(
    await client.read("oauth2/advertiser/get/", { app_id: app.appId, secret: app.secret }, accessToken),
  );
  if (!listed.success) throw unusable();
  const listedIds = [...new Set(listed.data.list.map((item) => item.advertiser_id))];
  const described: ListedAdAccount[] = [];
  for (let start = 0; start < listedIds.length; start += INFO_BATCH_SIZE) {
    const batch = listedIds.slice(start, start + INFO_BATCH_SIZE);
    const page = infoPageSchema.safeParse(
      await client.read(
        "advertiser/info/",
        { advertiser_ids: JSON.stringify(batch), fields: JSON.stringify(INFO_FIELDS) },
        accessToken,
      ),
    );
    if (!page.success) throw unusable();
    for (const raw of page.data.list) {
      const row = infoRowSchema.safeParse(raw);
      if (!row.success) continue;
      described.push({
        externalId: row.data.advertiser_id,
        name: nonBlank(row.data.name) ?? row.data.advertiser_id,
        currency: (row.data.currency ?? "").trim().toUpperCase(),
        timezone: row.data.display_timezone?.trim() ?? "",
        ...readStatus("TIKTOK", row.data.status, TIKTOK_STATUS),
      });
    }
  }
  const accounts = described.filter(usableAccount);
  if (accounts.length === 0) throw new TiktokPlatformError("TIKTOK_NO_ADVERTISERS");
  return { accounts, listedIds };
}
