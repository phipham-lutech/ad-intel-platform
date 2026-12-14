import { guarded } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { AdjustClient } from "@adintel/platform-clients";

// The API token alone is proven by asking Adjust for the apps it can see; app tokens are mapped per App later.
export class AdjustConnector implements PlatformConnector {
  constructor(private readonly client: AdjustClient) {}

  async validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const apiToken = draft.secret.api_token ?? "";
    await guarded("adjust", () => this.client.verifyToken(apiToken));
    return { storedSecret: { api_token: apiToken }, meta: {}, accounts: [] };
  }
}
