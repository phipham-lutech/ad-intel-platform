import type { SchedulerConfig } from "./config";
import type { AccountListing, DiscoveryCredential, SchedulerStore } from "./types";

export interface DiscoveryOptions {
  lookbackDays: number;
}

// The platform side of discovery: list the Ad Accounts one credential can see, each with its status and its Spend over
// the lookback in the account Original Currency as a decimal string (null when not read). One source per Ad Platform,
// built where the credential is decrypted.
export interface AccountDiscoverySource {
  listAccounts(credential: DiscoveryCredential, options: DiscoveryOptions): Promise<AccountListing>;
}

export type AccountDiscoverySources = Readonly<Record<string, AccountDiscoverySource | undefined>>;

export interface DiscoveryDeps {
  store: SchedulerStore;
  sources: AccountDiscoverySources;
  config: SchedulerConfig;
  now: () => number;
  warn?: (message: string) => void;
}

export interface DiscoveryReport {
  discovered: number;
  alertsOpened: number;
  alertsResolved: number;
  // Tracked Ad Accounts the platform now reports inactive, and those that came back.
  stopped: number;
  resumed: number;
  failedCredentialIds: string[];
  skippedPlatforms: string[];
}

export function isPositiveMoney(value: string): boolean {
  return /^[0-9]+(\.[0-9]+)?$/.test(value) && /[1-9]/.test(value);
}

// Periodic scan (FR-CON-04). Every Ad Account a credential can see is stored with is_tracked = false when new, and its
// status is read again, so an account the platform stopped is no longer pulled and one that came back is. One that
// has Spend but is not tracked gets an untracked_account alert in Data Health. The alert closes when the account is
// tracked or stops spending. Spend is compared as a decimal string, never as a float.
export async function runAccountDiscovery(deps: DiscoveryDeps): Promise<DiscoveryReport> {
  const warn = deps.warn ?? (() => undefined);
  const seenAt = new Date(deps.now());
  const report: DiscoveryReport = {
    discovered: 0,
    alertsOpened: 0,
    alertsResolved: 0,
    stopped: 0,
    resumed: 0,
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
    let listing: AccountListing;
    try {
      listing = await source.listAccounts(credential, { lookbackDays: deps.config.discoveryLookbackDays });
    } catch (error) {
      // Only the message: the error itself may hold the request.
      const reason = error instanceof Error ? error.message : "unknown error";
      warn(`could not list the Ad Accounts of ${credential.platform} credential ${credential.id}: ${reason}`);
      report.failedCredentialIds.push(credential.id);
      continue;
    }
    for (const account of listing.exact ? listing.accounts : []) {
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
    const changes = await deps.store.saveAccountStatuses(credential, listing, seenAt);
    if (changes === null) {
      continue;
    }
    report.stopped += changes.stopped.length;
    report.resumed += changes.resumed.length;
    if (changes.stopped.length > 0) {
      warn(
        `${credential.platform} reports tracked Ad Accounts inactive, no longer pulled: ${changes.stopped.join(", ")}`,
      );
    }
    if (changes.resumed.length > 0) {
      warn(
        `${credential.platform} no longer reports Ad Accounts inactive, pulled again: ${changes.resumed.join(", ")}`,
      );
    }
  }
  report.alertsResolved =
    (await deps.store.resolveUntrackedAlerts(notSpending)) + (await deps.store.resolveTrackedAccountAlerts());
  return report;
}
