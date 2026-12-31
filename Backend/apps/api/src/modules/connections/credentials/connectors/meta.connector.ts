import { listMetaAdAccounts } from "@adintel/platform-clients";

import { guarded } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { GraphGetter } from "@adintel/platform-clients";

// Listing the ad accounts the token manages is both the validity check and the discovery: a token Meta rejects fails
// the first page.
export class MetaConnector implements PlatformConnector {
  constructor(private readonly graph: GraphGetter) {}

  validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const secret = draft.secret;
    const accessToken = secret.access_token ?? "";
    const appId = secret.app_id ?? "";
    const appSecret = secret.app_secret ?? "";
    return guarded("meta", async () => {
      const { accounts } = await listMetaAdAccounts(this.graph, { token: accessToken, appId, appSecret });
      return {
        storedSecret: { access_token: accessToken, app_id: appId, app_secret: appSecret },
        meta: { app_id: appId },
        accounts,
      };
    });
  }
}
