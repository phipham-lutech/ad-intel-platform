import type { SchedulerConfig } from "./config";
import type { DiscoveredAccount, DiscoveryCredential, SchedulerStore } from "./types";

export interface DiscoveryOptions {
  lookbackDays: number;
}

// The platform side of discovery: list the Ad Accounts one credential can see, each with its Spend over the lookback
// in the account Original Currency as a decimal string (null when the platform did not say). One source per Ad
// Platform, built where the credential is decrypted.
export interface AccountDiscoverySource {
  listAccounts(credential: DiscoveryCredential, options: DiscoveryOptions): Promise<DiscoveredAccount[]>;
}

export type AccountDiscoverySources = Readonly<Record<string, AccountDiscoverySource | undefined>>;

export interface DiscoveryDeps {
  store: SchedulerStore;
  sources: AccountDiscoverySources;
  config: SchedulerConfig;
  now: () => number;
}

export interface DiscoveryReport {
  discovered: number;
  alertsOpened: number;
  alertsResolved: number;
  failedCredentialIds: string[];
  skippedPlatforms: string[];
}

export function isPositiveMoney(value: string): boolean {
  return /^[0-9]+(\.[0-9]+)?$/.test(value) && /[1-9]/.test(value);
}

// Daily scan (FR-CON-04). Every Ad Account a credential can see is stored with is_tracked = false when new, and one
// that has Spend but is not tracked gets an untracked_account alert in Data Health. The alert closes when the account
// is tracked or stops spending. Spend is compared as a decimal string, never as a float.
export async function runAccountDiscovery(deps: DiscoveryDeps): Promise<DiscoveryReport> {
  const seenAt = new Date(deps.now());
  const report: DiscoveryReport = {
    discovered: 0,
    alertsOpened: 0,
    alertsResolved: 0,
    failedCredentialIds: [],
    skippedPlatforms: [],
  };
  const notSpending: string[] = [];
  for (const credential of await deps.store.activeCredentials()) {
    const source = deps.sources[credential.platform];
    if (source === undefined) {
      if (!report.skippedPlatforms.includes(credential.platform)) {
        report.skippedPlatforms.push(credential.platform);
      }
      continue;
    }
    let accounts: DiscoveredAccount[];
    try {
      accounts = await source.listAccounts(credential, { lookbackDays: deps.config.discoveryLookbackDays });
    } catch {
      report.failedCredentialIds.push(credential.id);
      continue;
    }
    for (const account of accounts) {
      const spending = account.recentSpend !== null && isPositiveMoney(account.recentSpend);
      const saved = await deps.store.upsertDiscoveredAccount(credential, account, spending ? seenAt : null);
      report.discovered += 1;
      if (saved.isTracked) {
        continue;
      }
      if (spending) {
        if (await deps.store.openUntrackedAlert(saved.id, credential.platform)) {
          report.alertsOpened += 1;
        }
      } else if (account.recentSpend !== null) {
        notSpending.push(saved.id);
      }
    }
  }
  report.alertsResolved =
    (await deps.store.resolveUntrackedAlerts(notSpending)) + (await deps.store.resolveTrackedAccountAlerts());
  return report;
}
