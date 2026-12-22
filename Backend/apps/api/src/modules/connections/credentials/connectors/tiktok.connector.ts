import { TiktokPlatformError } from "@adintel/platform-clients";
import { z } from "zod";

import { guarded, nonBlank, readStatus, usableAccount } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { DiscoveredAccount, PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { TiktokClient } from "@adintel/platform-clients";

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

// The auth_code is single use: it is exchanged once and only the long-lived token is kept. A token pasted directly
// (kind access_token) skips the exchange, so it can be tried again. advertiser/get also checks the app secret and the
// token, so a wrong secret or a revoked token fails here before anything is saved.
export class TiktokConnector implements PlatformConnector {
  constructor(private readonly client: TiktokClient) {}

  validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const appId = draft.secret.app_id ?? "";
    const appSecret = draft.secret.app_secret ?? "";
    return guarded("tiktok", async () => {
      const accessToken =
        draft.kind === "access_token"
          ? (draft.secret.access_token ?? "")
          : (await this.client.exchangeAuthCode({ appId, secret: appSecret }, draft.secret.auth_code ?? ""))
              .accessToken;
      const listed = listedSchema.safeParse(
        await this.client.read("oauth2/advertiser/get/", { app_id: appId, secret: appSecret }, accessToken),
      );
      if (!listed.success) throw unusable();
      const ids = [...new Set(listed.data.list.map((item) => item.advertiser_id))];
      const accounts: DiscoveredAccount[] = [];
      for (let start = 0; start < ids.length; start += INFO_BATCH_SIZE) {
        const batch = ids.slice(start, start + INFO_BATCH_SIZE);
        const page = infoPageSchema.safeParse(
          await this.client.read(
            "advertiser/info/",
            { advertiser_ids: JSON.stringify(batch), fields: JSON.stringify(INFO_FIELDS) },
            accessToken,
          ),
        );
        if (!page.success) throw unusable();
        for (const raw of page.data.list) {
          const row = infoRowSchema.safeParse(raw);
          if (!row.success) continue;
          accounts.push({
            externalId: row.data.advertiser_id,
            name: nonBlank(row.data.name) ?? row.data.advertiser_id,
            currency: (row.data.currency ?? "").trim().toUpperCase(),
            timezone: row.data.display_timezone?.trim() ?? "",
            ...readStatus("TIKTOK", row.data.status, TIKTOK_STATUS),
          });
        }
      }
      const usable = accounts.filter(usableAccount);
      if (usable.length === 0) throw new TiktokPlatformError("TIKTOK_NO_ADVERTISERS");
      return {
        storedSecret: { app_id: appId, app_secret: appSecret, access_token: accessToken },
        meta: { app_id: appId },
        accounts: usable,
      };
    });
  }
}
