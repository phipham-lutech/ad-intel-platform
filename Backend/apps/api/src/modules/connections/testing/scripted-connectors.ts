import type { Provider } from "../connections.schemas";
import type { CredentialDraft } from "../connections.schemas";
import type {
  DiscoveredAccount,
  PlatformConnector,
  PlatformConnectors,
  ValidatedConnection,
} from "../credentials/platform-connector";

export type Script = { accounts: DiscoveredAccount[] } | { fail: Error };

// A connector whose answer the test sets. It records every draft it was asked to validate.
export class ScriptedConnector implements PlatformConnector {
  script: Script = { accounts: [] };
  readonly seen: CredentialDraft[] = [];

  validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    this.seen.push(draft);
    if ("fail" in this.script) return Promise.reject(this.script.fail);
    return Promise.resolve({
      storedSecret: { ...draft.secret },
      meta: { source: "scripted" },
      accounts: this.script.accounts,
    });
  }
}

export function scriptedConnectors(): Record<Provider, ScriptedConnector> & PlatformConnectors {
  return {
    meta: new ScriptedConnector(),
    google: new ScriptedConnector(),
    tiktok: new ScriptedConnector(),
    adjust: new ScriptedConnector(),
    ads_management: new ScriptedConnector(),
    anthropic: new ScriptedConnector(),
    gemini: new ScriptedConnector(),
    gemini_gateway: new ScriptedConnector(),
    openai: new ScriptedConnector(),
  };
}

export function account(externalId: string, name = externalId): DiscoveredAccount {
  return { externalId, name, currency: "VND", timezone: "Asia/Ho_Chi_Minh" };
}
