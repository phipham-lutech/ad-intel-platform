import { AdjustPlatformError } from "@adintel/platform-clients";

import { authErrors } from "../../../iam/auth/auth.errors";
import { guarded, nonBlank } from "../platform-connector";

import type { CredentialDraft } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { AdjustClient } from "@adintel/platform-clients";

export interface AdjustConnectorDeps {
  readonly client: AdjustClient;
  readonly knownAppTokens: () => Promise<readonly string[]>;
  readonly now: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// UNVERIFIED(SPK-002): Adjust has no token check endpoint we know of, so the token is proven by a one-day report for
// one app token: a mapped one, or the optional app_token typed with the credential when no mapping exists yet.
export class AdjustConnector implements PlatformConnector {
  constructor(private readonly deps: AdjustConnectorDeps) {}

  async validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const apiToken = draft.secret.api_token ?? "";
    const sample = nonBlank(draft.secret.app_token) ?? (await this.deps.knownAppTokens())[0];
    if (sample === undefined) throw authErrors.validation("secret.app_token");
    const yesterday = isoDay(new Date(this.deps.now().getTime() - DAY_MS));
    await guarded("adjust", async () => {
      try {
        await this.deps.client.fetchReport(apiToken, {
          appTokens: [sample],
          fromDay: yesterday,
          toDay: yesterday,
          cohortDays: [],
        });
      } catch (error) {
        // A response we cannot read still proves the token was accepted; only a rejection or an outage fails the check.
        if (error instanceof AdjustPlatformError && error.reason === "ADJUST_RESPONSE_INVALID") return;
        throw error;
      }
    });
    return { storedSecret: { api_token: apiToken }, meta: {}, accounts: [] };
  }
}
