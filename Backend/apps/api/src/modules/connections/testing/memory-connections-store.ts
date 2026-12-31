import { randomUUID } from "node:crypto";

import type { AppScope } from "../../iam/rbac/app-scope";
import type {
  AdAccountFilter,
  AdAccountListQuery,
  AdAccountRecord,
  AdAccountRepository,
  AdAccountSummary,
} from "../ad-accounts/ad-account.repository";
import type { CredentialRecord, CredentialRepository, CredentialWrite } from "../credentials/credential.repository";
import type { MappingChangeNotice, MappingEventPublisher } from "../mappings/mapping-event.publisher";
import type {
  AdjustMappingRecord,
  AlertKind,
  CampaignMappingRow,
  MappingRepository,
  MappingSource,
  MappingTransaction,
  SetAdjustTokenResult,
  UnmappedCampaignRecord,
} from "../mappings/mapping.repository";

const STATUS_ORDER: readonly AdAccountRecord["platformStatus"][] = ["active", "unknown", "inactive"];

export interface StoredCredential extends CredentialRecord {
  secretEnc: string;
  meta: Record<string, string>;
}

export interface StoredApp {
  id: string;
  name: string;
  os: "android" | "ios";
  adjustToken: string | null;
  adjustTokenSource: "auto" | "manual" | null;
  storeId: string;
}

export interface StoredAlert {
  kind: AlertKind;
  ref: Record<string, unknown>;
  status: "open" | "resolved";
}

interface Snapshot {
  campaigns: Map<string, CampaignMappingRow>;
  alerts: StoredAlert[];
}

// In-memory stand-ins for the three Postgres repositories, sharing state the way the tables do.
export class MemoryConnectionsStore {
  readonly credentials = new Map<string, StoredCredential>();
  readonly accounts = new Map<string, AdAccountRecord>();
  readonly apps = new Map<string, StoredApp>();
  readonly campaigns = new Map<string, CampaignMappingRow>();
  // Campaign ID on the ad platform to App.
  readonly campaignApps = new Map<string, string>();
  alerts: StoredAlert[] = [];
  // What the rollup says about Campaigns without an App; the SQL that finds and orders them is not stood in for.
  readonly unmappedWithDelivery: UnmappedCampaignRecord[] = [];

  addApp(name: string, os: "android" | "ios" = "android", storeId = `com.example.${name}`): StoredApp {
    const app: StoredApp = { id: randomUUID(), name, os, adjustToken: null, adjustTokenSource: null, storeId };
    this.apps.set(app.id, app);
    return app;
  }

  addCampaign(appId: string | null, source: MappingSource): CampaignMappingRow {
    const campaign: CampaignMappingRow = { id: randomUUID(), appId, source };
    this.campaigns.set(campaign.id, campaign);
    return campaign;
  }

  readonly credentialRepository: CredentialRepository = {
    list: () => Promise.resolve([...this.credentials.values()].map((stored) => this.publicRecord(stored))),
    find: (id) => Promise.resolve(this.credentials.get(id) ?? null),
    secretOf: (id) => Promise.resolve(this.credentials.get(id)?.secretEnc ?? null),
    create: (write) => this.createCredential(write),
    replace: (id, write) => this.replaceCredential(id, write),
    setStatus: (id, status) => {
      const current = this.credentials.get(id);
      if (current === undefined) return Promise.resolve(null);
      const next = { ...current, status, ...(status === "active" ? { lastErrorCode: null, lastErrorAt: null } : {}) };
      this.credentials.set(id, next);
      return Promise.resolve(this.publicRecord(next));
    },
    remove: (id) => {
      for (const row of this.accounts.values()) {
        if (row.credentialId === id) this.accounts.set(row.id, { ...row, credentialId: null });
      }
      return Promise.resolve(this.credentials.delete(id));
    },
  };

  readonly adAccountRepository: AdAccountRepository = {
    list: (query) => this.listAccounts(query),
    count: (filter) => this.countAccounts(filter),
    summary: () => Promise.resolve(this.summarizeAccounts()),
    setTrackedMany: (filter, isTracked) => this.setTrackedMany(filter, isTracked),
    setTracked: (id, isTracked) => this.setTracked(id, isTracked),
  };

  readonly mappingRepository: MappingRepository = {
    listAdjustMappings: (scope) => this.listAdjustMappings(scope),
    setAdjustToken: (appId, token) => this.setAdjustToken(appId, token),
    listAppsWithoutAdjustToken: () =>
      Promise.resolve(
        [...this.apps.values()]
          .filter((app) => app.adjustToken === null)
          .map(({ id, name, storeId, os }) => ({ appId: id, name, storeId, os })),
      ),
    heldAdjustTokens: () => Promise.resolve(this.heldTokens()),
    appsOfCampaigns: (ids) =>
      Promise.resolve(new Map([...this.campaignApps].filter(([externalId]) => ids.includes(externalId)))),
    saveMatchedAdjustTokens: (matches) => Promise.resolve(this.saveMatches(matches)),
    listUnmappedCampaigns: (_days, offset, limit) =>
      Promise.resolve({
        rows: this.unmappedWithDelivery.slice(offset, offset + limit),
        total: this.unmappedWithDelivery.length,
      }),
    transaction: (work) => this.transaction(work),
  };

  private publicRecord(stored: StoredCredential): CredentialRecord {
    return {
      id: stored.id,
      provider: stored.provider,
      kind: stored.kind,
      label: stored.label,
      status: stored.status,
      lastErrorCode: stored.lastErrorCode,
      lastErrorAt: stored.lastErrorAt,
      rotatedAt: stored.rotatedAt,
      createdAt: stored.createdAt,
    };
  }

  private matchingAccounts(filter: AdAccountFilter): AdAccountRecord[] {
    const search = filter.search?.toLowerCase();
    const compact = search?.replace(/[-\s]/g, "");
    return [...this.accounts.values()]
      .filter((row) => filter.platform === undefined || row.platform === filter.platform)
      .filter((row) => filter.isTracked === undefined || row.isTracked === filter.isTracked)
      .filter((row) => {
        if (search === undefined || compact === undefined) return true;
        const label = row.credentialId === null ? "" : (this.credentials.get(row.credentialId)?.label ?? "");
        return (
          row.name.toLowerCase().includes(search) ||
          row.externalId.toLowerCase().includes(search) ||
          row.externalId
            .replace(/-/g, "")
            .toLowerCase()
            .includes(compact === "" ? search : compact) ||
          label.toLowerCase().includes(search)
        );
      });
  }

  private listAccounts(query: AdAccountListQuery): Promise<AdAccountRecord[]> {
    const rows = this.matchingAccounts(query).sort(
      (a, b) =>
        Number(b.isTracked) - Number(a.isTracked) ||
        STATUS_ORDER.indexOf(a.platformStatus) - STATUS_ORDER.indexOf(b.platformStatus) ||
        a.name.localeCompare(b.name),
    );
    return Promise.resolve(rows.slice(query.offset, query.offset + query.limit));
  }

  private countAccounts(filter: AdAccountFilter): Promise<number> {
    return Promise.resolve(this.matchingAccounts(filter).length);
  }

  private summarizeAccounts(): AdAccountSummary {
    const rows = [...this.accounts.values()];
    const withStatus = (status: AdAccountRecord["platformStatus"]): number =>
      rows.filter((row) => row.platformStatus === status).length;
    return {
      total: rows.length,
      active: withStatus("active"),
      inactive: withStatus("inactive"),
      unknown: withStatus("unknown"),
      tracked: rows.filter((row) => row.isTracked).length,
    };
  }

  private setTrackedMany(filter: AdAccountFilter, isTracked: boolean): Promise<number> {
    const changing = this.matchingAccounts(filter).filter(
      (row) => row.isTracked !== isTracked && (!isTracked || row.platformStatus !== "inactive"),
    );
    for (const row of changing) this.accounts.set(row.id, { ...row, isTracked });
    return Promise.resolve(changing.length);
  }

  private createCredential(write: CredentialWrite): Promise<CredentialRecord> {
    const stored: StoredCredential = {
      id: randomUUID(),
      provider: write.provider,
      kind: write.kind,
      label: write.label,
      status: "active",
      lastErrorCode: null,
      lastErrorAt: null,
      rotatedAt: null,
      createdAt: write.now,
      secretEnc: write.secretEnc,
      meta: { ...write.meta },
    };
    this.credentials.set(stored.id, stored);
    this.upsertAccounts(stored.id, write);
    return Promise.resolve(stored);
  }

  private replaceCredential(id: string, write: CredentialWrite): Promise<CredentialRecord | null> {
    const current = this.credentials.get(id);
    if (current?.provider !== write.provider) return Promise.resolve(null);
    const next: StoredCredential = {
      ...current,
      kind: write.kind,
      label: write.label,
      status: "active",
      lastErrorCode: null,
      lastErrorAt: null,
      rotatedAt: write.now,
      secretEnc: write.secretEnc,
      meta: { ...write.meta },
    };
    this.credentials.set(id, next);
    this.upsertAccounts(id, write);
    return Promise.resolve(next);
  }

  private upsertAccounts(credentialId: string, write: CredentialWrite): void {
    for (const found of write.accounts) {
      const existing = [...this.accounts.values()].find(
        (row) => row.platform === write.provider && row.externalId === found.externalId,
      );
      const ownerActive =
        existing?.credentialId !== null && existing?.credentialId !== undefined
          ? this.credentials.get(existing.credentialId)?.status === "active"
          : false;
      const keepOwner = existing?.credentialId !== null && existing?.credentialId !== credentialId && ownerActive;
      const row: AdAccountRecord = {
        id: existing?.id ?? randomUUID(),
        platform: write.provider,
        externalId: found.externalId,
        name: found.name,
        currency: existing?.currency ?? found.currency,
        timezone: existing?.timezone ?? found.timezone,
        isTracked: existing?.isTracked ?? false,
        credentialId: keepOwner ? (existing?.credentialId ?? null) : credentialId,
        lastSeenSpendAt: existing?.lastSeenSpendAt ?? null,
        platformStatus:
          found.status === undefined || found.status === "unknown"
            ? (existing?.platformStatus ?? "unknown")
            : found.status,
        platformStatusReason:
          found.status === undefined || found.status === "unknown"
            ? (existing?.platformStatusReason ?? null)
            : (found.statusReason ?? null),
        statusCheckedAt: write.now,
      };
      this.accounts.set(row.id, row);
    }
    const listed = new Set(write.accounts.map((found) => found.externalId));
    for (const row of this.accounts.values()) {
      if (
        row.platform === write.provider &&
        row.credentialId === credentialId &&
        !listed.has(row.externalId) &&
        row.platformStatus !== "inactive"
      ) {
        this.accounts.set(row.id, {
          ...row,
          platformStatus: "inactive",
          platformStatusReason: "NOT_LISTED",
          statusCheckedAt: write.now,
        });
      }
    }
  }

  private setTracked(id: string, isTracked: boolean): Promise<AdAccountRecord | null> {
    const row = this.accounts.get(id);
    if (row === undefined) return Promise.resolve(null);
    const next = { ...row, isTracked };
    this.accounts.set(id, next);
    return Promise.resolve(next);
  }

  private listAdjustMappings(scope: AppScope): Promise<AdjustMappingRecord[]> {
    return Promise.resolve(
      [...this.apps.values()]
        .filter((app) => scope.allows(app.id))
        .map((app) => ({
          appId: app.id,
          appName: app.name,
          os: app.os,
          adjustAppToken: app.adjustToken,
          adjustTokenSource: app.adjustTokenSource,
        })),
    );
  }

  private setAdjustToken(appId: string, token: string): Promise<SetAdjustTokenResult> {
    const app = this.apps.get(appId);
    if (app === undefined) return Promise.resolve({ status: "app_missing" });
    if ([...this.apps.values()].some((other) => other.id !== appId && other.adjustToken === token)) {
      return Promise.resolve({ status: "token_in_use" });
    }
    app.adjustToken = token;
    app.adjustTokenSource = "manual";
    return Promise.resolve({
      status: "ok",
      mapping: { appId, appName: app.name, os: app.os, adjustAppToken: token, adjustTokenSource: "manual" },
    });
  }

  private heldTokens(): Set<string> {
    return new Set([...this.apps.values()].flatMap((app) => (app.adjustToken === null ? [] : [app.adjustToken])));
  }

  private saveMatches(matches: readonly { appId: string; appToken: string }[]): string[] {
    return matches.flatMap(({ appId, appToken }) => {
      const app = this.apps.get(appId);
      if (app?.adjustToken !== null || this.heldTokens().has(appToken)) return [];
      app.adjustToken = appToken;
      app.adjustTokenSource = "auto";
      return [appId];
    });
  }

  private async transaction<T>(work: (tx: MappingTransaction) => Promise<T>): Promise<T> {
    const before: Snapshot = {
      campaigns: new Map(this.campaigns),
      alerts: this.alerts.map((alert) => ({ ...alert })),
    };
    try {
      return await work(this.transactionView());
    } catch (error) {
      this.campaigns.clear();
      for (const [id, row] of before.campaigns) this.campaigns.set(id, row);
      this.alerts = before.alerts;
      throw error;
    }
  }

  private transactionView(): MappingTransaction {
    return {
      lockCampaign: (id) => Promise.resolve(this.campaigns.get(id) ?? null),
      appExists: (id) => Promise.resolve(this.apps.has(id)),
      setCampaignApp: (id, appId, source) => {
        this.campaigns.set(id, { id, appId, source });
        return Promise.resolve();
      },
      resolveAlerts: (campaignId, kinds) => {
        for (const alert of this.alerts) {
          if (alert.status === "open" && kinds.includes(alert.kind) && alert.ref.campaign_id === campaignId) {
            alert.status = "resolved";
          }
        }
        return Promise.resolve();
      },
      openConflictAlert: (ref) => {
        const duplicate = this.alerts.some(
          (alert) =>
            alert.status === "open" &&
            alert.kind === "app_mapping_conflict" &&
            JSON.stringify(alert.ref) === JSON.stringify(ref),
        );
        if (!duplicate) this.alerts.push({ kind: "app_mapping_conflict", ref, status: "open" });
        return Promise.resolve();
      },
    };
  }
}

export class MemoryMappingEvents implements MappingEventPublisher {
  readonly published: MappingChangeNotice[] = [];
  readonly adjustTokensSet: string[] = [];
  failNext = false;

  publishMappingChanged(notice: MappingChangeNotice): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("redis down"));
    }
    this.published.push(notice);
    return Promise.resolve();
  }

  publishAdjustTokenSet(appId: string): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error("redis down"));
    }
    this.adjustTokensSet.push(appId);
    return Promise.resolve();
  }
}
