import type {
  AccountState,
  BackfillDay,
  BackfillPlan,
  CredentialStatus,
  DeliveryWatermark,
  DiscoveredAccount,
  DiscoveryCredential,
  GapHour,
  SavedAccount,
  SchedulerStore,
  TrackedAccount,
  WatermarkStatus,
} from "../types";

interface MemoryAccount {
  id: string;
  platform: string;
  externalId: string;
  name: string;
  isTracked: boolean;
  credentialId: string | null;
  lastSeenSpendAt: Date | null;
}

interface MemoryCredential extends DiscoveryCredential {
  status: CredentialStatus;
}

interface MemoryPlan {
  windowFrom: string;
  windowTo: string;
  completed: boolean;
}

export interface MemoryAlert {
  id: number;
  kind: string;
  ref: { ad_account_id: string; platform: string };
  status: "open" | "resolved";
}

const openStates: readonly WatermarkStatus[] = ["pending", "gap_retrying"];

export class MemorySchedulerStore implements SchedulerStore {
  readonly accounts = new Map<string, MemoryAccount>();
  readonly credentials = new Map<string, MemoryCredential>();
  readonly watermarks = new Map<string, DeliveryWatermark>();
  readonly plans = new Map<string, MemoryPlan>();
  readonly alerts: MemoryAlert[] = [];

  addCredential(id: string, platform: string, status: CredentialStatus = "active"): void {
    this.credentials.set(id, { id, platform, kind: "token", secretEnc: `enc:${id}`, meta: {}, status });
  }

  replaceCredential(accountId: string, credentialId: string): void {
    const account = this.accounts.get(accountId);
    if (account) {
      account.credentialId = credentialId;
    }
  }

  setCredentialStatus(id: string, status: CredentialStatus): void {
    const credential = this.credentials.get(id);
    if (credential) {
      credential.status = status;
    }
  }

  addAccount(init: {
    id: string;
    platform: string;
    externalId: string;
    isTracked: boolean;
    credentialId: string | null;
  }): TrackedAccount {
    this.accounts.set(init.id, { ...init, name: init.externalId, lastSeenSpendAt: null });
    return { id: init.id, platform: init.platform, externalId: init.externalId, credentialId: init.credentialId ?? "" };
  }

  setWatermark(row: DeliveryWatermark): void {
    this.watermarks.set(watermarkKey(row.adAccountId, row.reportingDate, row.reportingHour), row);
  }

  statusOf(adAccountId: string, date: string, hour: number): WatermarkStatus | undefined {
    return this.watermarks.get(watermarkKey(adAccountId, date, hour))?.status;
  }

  openAlerts(kind: string): MemoryAlert[] {
    return this.alerts.filter((alert) => alert.kind === kind && alert.status === "open");
  }

  trackedAccounts(): Promise<TrackedAccount[]> {
    const tracked: TrackedAccount[] = [];
    for (const account of this.accounts.values()) {
      const credential = account.credentialId === null ? undefined : this.credentials.get(account.credentialId);
      if (account.isTracked && credential?.status === "active") {
        tracked.push({
          id: account.id,
          platform: account.platform,
          externalId: account.externalId,
          credentialId: credential.id,
        });
      }
    }
    return Promise.resolve(tracked);
  }

  async trackedAccount(adAccountId: string): Promise<TrackedAccount | null> {
    return (await this.trackedAccounts()).find((account) => account.id === adAccountId) ?? null;
  }

  accountState(platform: string, externalId: string): Promise<AccountState | null> {
    for (const account of this.accounts.values()) {
      if (account.platform === platform && account.externalId === externalId) {
        const credential = account.credentialId === null ? undefined : this.credentials.get(account.credentialId);
        return Promise.resolve({ tracked: account.isTracked, credentialStatus: credential?.status ?? null });
      }
    }
    return Promise.resolve(null);
  }

  async deliveryWatermarks(from: string, to: string): Promise<DeliveryWatermark[]> {
    const tracked = new Set((await this.trackedAccounts()).map((account) => account.id));
    return [...this.watermarks.values()].filter(
      (row) => tracked.has(row.adAccountId) && row.reportingDate >= from && row.reportingDate <= to,
    );
  }

  markGapHours(gaps: readonly GapHour[]): Promise<void> {
    for (const gap of gaps) {
      const key = watermarkKey(gap.account.id, gap.reportingDate, gap.reportingHour);
      const existing = this.watermarks.get(key);
      if (existing === undefined) {
        this.setWatermark({
          adAccountId: gap.account.id,
          reportingDate: gap.reportingDate,
          reportingHour: gap.reportingHour,
          status: "gap_retrying",
          hourlyUnavailable: false,
        });
      } else if (existing.status === "pending") {
        this.setWatermark({ ...existing, status: "gap_retrying" });
      }
    }
    return Promise.resolve();
  }

  plannedAccountIds(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(this.plans.keys()));
  }

  createBackfillPlan(plan: BackfillPlan): Promise<void> {
    for (const seed of plan.seeds) {
      const key = watermarkKey(plan.account.id, seed.reportingDate, seed.reportingHour);
      if (!this.watermarks.has(key)) {
        this.setWatermark({
          adAccountId: plan.account.id,
          reportingDate: seed.reportingDate,
          reportingHour: seed.reportingHour,
          status: "pending",
          hourlyUnavailable: seed.hourlyUnavailable,
        });
      }
    }
    const existing = this.plans.get(plan.account.id);
    this.plans.set(plan.account.id, {
      windowFrom: existing && existing.windowFrom < plan.windowFrom ? existing.windowFrom : plan.windowFrom,
      windowTo: existing && existing.windowTo > plan.windowTo ? existing.windowTo : plan.windowTo,
      completed: false,
    });
    return Promise.resolve();
  }

  async openBackfillDays(adAccountId?: string): Promise<BackfillDay[]> {
    const days: BackfillDay[] = [];
    for (const account of await this.trackedAccounts()) {
      const plan = this.plans.get(account.id);
      if (plan === undefined || plan.completed || (adAccountId !== undefined && adAccountId !== account.id)) {
        continue;
      }
      const byDate = new Map<string, BackfillDay>();
      for (const row of this.watermarks.values()) {
        if (
          row.adAccountId === account.id &&
          row.reportingDate >= plan.windowFrom &&
          row.reportingDate <= plan.windowTo &&
          openStates.includes(row.status)
        ) {
          const day = byDate.get(row.reportingDate) ?? {
            account,
            reportingDate: row.reportingDate,
            hours: [],
            hourlyUnavailable: false,
          };
          day.hours.push(row.reportingHour);
          day.hourlyUnavailable ||= row.hourlyUnavailable;
          byDate.set(row.reportingDate, day);
        }
      }
      days.push(
        ...[...byDate.values()]
          .map((day) => ({ ...day, hours: day.hours.sort((a, b) => a - b) }))
          .sort((a, b) => b.reportingDate.localeCompare(a.reportingDate)),
      );
    }
    return days;
  }

  completeFinishedPlans(): Promise<number> {
    let completed = 0;
    for (const [accountId, plan] of this.plans) {
      const unfinished = [...this.watermarks.values()].some(
        (row) =>
          row.adAccountId === accountId &&
          row.reportingDate >= plan.windowFrom &&
          row.reportingDate <= plan.windowTo &&
          openStates.includes(row.status),
      );
      if (!plan.completed && !unfinished) {
        plan.completed = true;
        completed += 1;
      }
    }
    return Promise.resolve(completed);
  }

  activeCredentials(): Promise<DiscoveryCredential[]> {
    return Promise.resolve([...this.credentials.values()].filter((credential) => credential.status === "active"));
  }

  upsertDiscoveredAccount(
    credential: DiscoveryCredential,
    account: DiscoveredAccount,
    seenSpendAt: Date | null,
  ): Promise<SavedAccount> {
    const existing = [...this.accounts.values()].find(
      (candidate) => candidate.platform === credential.platform && candidate.externalId === account.externalId,
    );
    if (existing) {
      existing.name = account.name;
      existing.credentialId ??= credential.id;
      existing.lastSeenSpendAt = seenSpendAt ?? existing.lastSeenSpendAt;
      return Promise.resolve({ id: existing.id, isTracked: existing.isTracked });
    }
    const id = `acc-${String(this.accounts.size + 1)}`;
    this.accounts.set(id, {
      id,
      platform: credential.platform,
      externalId: account.externalId,
      name: account.name,
      isTracked: false,
      credentialId: credential.id,
      lastSeenSpendAt: seenSpendAt,
    });
    return Promise.resolve({ id, isTracked: false });
  }

  openUntrackedAlert(adAccountId: string, platform: string): Promise<boolean> {
    const exists = this.alerts.some(
      (alert) =>
        alert.kind === "untracked_account" && alert.status === "open" && alert.ref.ad_account_id === adAccountId,
    );
    if (!exists) {
      this.alerts.push({
        id: this.alerts.length + 1,
        kind: "untracked_account",
        ref: { ad_account_id: adAccountId, platform },
        status: "open",
      });
    }
    return Promise.resolve(!exists);
  }

  resolveUntrackedAlerts(adAccountIds: readonly string[]): Promise<number> {
    let resolved = 0;
    for (const alert of this.alerts) {
      if (
        alert.status === "open" &&
        alert.kind === "untracked_account" &&
        adAccountIds.includes(alert.ref.ad_account_id)
      ) {
        alert.status = "resolved";
        resolved += 1;
      }
    }
    return Promise.resolve(resolved);
  }

  resolveTrackedAccountAlerts(): Promise<number> {
    const tracked = [...this.accounts.values()].filter((account) => account.isTracked).map((account) => account.id);
    return this.resolveUntrackedAlerts(tracked);
  }
}

function watermarkKey(adAccountId: string, date: string, hour: number): string {
  return `${adAccountId}|${date}|${String(hour)}`;
}
