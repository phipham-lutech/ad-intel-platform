import { listTiktokAdAccounts } from "@adintel/platform-clients";

import { guarded } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { TiktokClient } from "@adintel/platform-clients";

// The auth_code is single use: it is exchanged once and only the long-lived token is kept. A token pasted directly
// (kind access_token) skips the exchange, so it can be tried again. The listing also checks the app secret and the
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
      const { accounts } = await listTiktokAdAccounts(this.client, { appId, secret: appSecret }, accessToken);
      return {
        storedSecret: { app_id: appId, app_secret: appSecret, access_token: accessToken },
        meta: { app_id: appId },
        accounts,
      };
    });
  }
}
