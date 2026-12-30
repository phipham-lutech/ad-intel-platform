import { ADJUST_UTC_OFFSET, AdjustPlatformError } from "@adintel/platform-clients";
import { Inject, Injectable } from "@nestjs/common";

import { findAdjustTokens } from "./adjust-token-match";
import { MAPPING_EVENT_PUBLISHER } from "./mapping-event.publisher";
import { MAPPING_REPOSITORY } from "./mapping.repository";
import { connectionErrors } from "../connections.errors";
import { CONNECTIONS_CLOCK, SECRET_CIPHER } from "../connections.tokens";
import { CREDENTIAL_REPOSITORY } from "../credentials/credential.repository";

import type { AdjustTokenEvidence } from "./adjust-token-match";
import type { MappingEventPublisher } from "./mapping-event.publisher";
import type { AppWithoutTokenRecord, MappingRepository } from "./mapping.repository";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Clock, OptionalCipher } from "../connections.tokens";
import type { CredentialRepository } from "../credentials/credential.repository";
import type { AdjustCampaignInstalls, AdjustClient } from "@adintel/platform-clients";

export const ADJUST_TOKEN_SOURCE_CLIENT = Symbol("ADJUST_TOKEN_SOURCE_CLIENT");
export type AdjustTokenSourceClient = Pick<AdjustClient, "listApps" | "fetchCampaignInstalls">;

const DAY_MS = 86_400_000;
const EVIDENCE_DAYS = 365;
// Keeps the report URL short; one call covers the free tokens of the account today.
const TOKENS_PER_REPORT = 200;

export interface AdjustTokenCandidateView {
  adjust_app_token: string;
  adjust_app_name: string;
  same_store_id: boolean;
  campaign_count: number;
  install_count: number;
}

export interface AdjustTokenMatchView extends AdjustTokenCandidateView {
  app_id: string;
  app_name: string;
  os: "android" | "ios";
}

export interface UnmatchedAppView {
  app_id: string;
  app_name: string;
  store_id: string;
  os: "android" | "ios";
  candidates: AdjustTokenCandidateView[];
}

export interface AdjustTokenSyncView {
  matched: AdjustTokenMatchView[];
  unmatched: UnmatchedAppView[];
}

function reportDay(at: number): string {
  return new Date(at + Number.parseInt(ADJUST_UTC_OFFSET, 10) * 3_600_000).toISOString().slice(0, 10);
}

function readApiToken(plain: string): string | null {
  const secret = JSON.parse(plain) as { api_token?: unknown } | null;
  return typeof secret?.api_token === "string" && secret.api_token !== "" ? secret.api_token : null;
}

// The API token was accepted when it was stored, so only Adjust saying otherwise is about the credential.
async function asking<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof AdjustPlatformError)) throw error;
    throw error.reason === "ADJUST_TOKEN_REJECTED"
      ? connectionErrors.credentialInvalid("adjust", error.reason)
      : connectionErrors.platformUnavailable("adjust", error.reason);
  }
}

// Finds the Adjust app token of every App that has none, on demand. The workers already match by Store ID every 15
// minutes; this also reads a year of installs by Campaign, which is too heavy to repeat on every tick.
@Injectable()
export class AdjustTokenSyncService {
  constructor(
    @Inject(MAPPING_REPOSITORY) private readonly mappings: MappingRepository,
    @Inject(MAPPING_EVENT_PUBLISHER) private readonly events: MappingEventPublisher,
    @Inject(CREDENTIAL_REPOSITORY) private readonly credentials: CredentialRepository,
    @Inject(SECRET_CIPHER) private readonly cipher: OptionalCipher,
    @Inject(ADJUST_TOKEN_SOURCE_CLIENT) private readonly adjust: AdjustTokenSourceClient,
    @Inject(CONNECTIONS_CLOCK) private readonly now: Clock,
  ) {}

  async sync(scope: AppScope, audit: AuditRecorder): Promise<AdjustTokenSyncView> {
    // Matched over every App, so a token two Apps could claim is not given to the one the caller happens to see.
    const apps = await this.mappings.listAppsWithoutAdjustToken();
    const visible = new Map(apps.filter((app) => scope.allows(app.appId)).map((app) => [app.appId, app]));
    if (visible.size === 0) return { matched: [], unmatched: [] };

    const apiToken = await this.apiToken();
    const listings = await asking(() => this.adjust.listApps(apiToken));
    const held = await this.mappings.heldAdjustTokens();
    const free = listings.map((listing) => listing.appToken).filter((token) => !held.has(token));
    const installs = await this.campaignInstalls(apiToken, free);
    const campaignApps = await this.mappings.appsOfCampaigns([...new Set(installs.map((r) => r.campaign_id_network))]);
    const { found, unresolved } = findAdjustTokens({ apps, listings, held, installs, campaignApps });

    const mine = found.filter((match) => visible.has(match.appId));
    const saved = new Set(mine.length === 0 ? [] : await this.mappings.saveMatchedAdjustTokens(mine));
    // A lost signal only leaves the older cohorts to the 02:00 batch.
    await Promise.all([...saved].map((id) => this.events.publishAdjustTokenSet(id).catch(() => undefined)));

    const names = new Map(listings.map((listing) => [listing.appToken, listing.name]));
    const candidateView = (evidence: AdjustTokenEvidence): AdjustTokenCandidateView => ({
      adjust_app_token: evidence.appToken,
      adjust_app_name: names.get(evidence.appToken) ?? "",
      same_store_id: evidence.sameStoreId,
      campaign_count: evidence.campaigns,
      install_count: evidence.installs,
    });
    const unmatchedView = (app: AppWithoutTokenRecord): UnmatchedAppView => ({
      app_id: app.appId,
      app_name: app.name,
      store_id: app.storeId,
      os: app.os,
      candidates: (unresolved.find((row) => row.appId === app.appId)?.candidates ?? []).map(candidateView),
    });
    const matched = mine.flatMap((match) => {
      const app = visible.get(match.appId);
      if (app === undefined || !saved.has(match.appId)) return [];
      return [{ app_id: app.appId, app_name: app.name, os: app.os, ...candidateView(match) }];
    });
    const unmatched = [...visible.values()].filter((app) => !saved.has(app.appId)).map(unmatchedView);
    audit({ after: { matched } });
    return { matched, unmatched };
  }

  // The same credential the workers pull with: the one entered last.
  private async apiToken(): Promise<string> {
    if (this.cipher === null) throw connectionErrors.credentialStoreUnavailable();
    const enteredAt = (row: { rotatedAt: Date | null; createdAt: Date }): number =>
      (row.rotatedAt ?? row.createdAt).getTime();
    const [current] = (await this.credentials.list())
      .filter((row) => row.provider === "adjust" && row.status === "active")
      .sort((a, b) => enteredAt(b) - enteredAt(a));
    const secretEnc = current === undefined ? null : await this.credentials.secretOf(current.id);
    if (secretEnc === null) throw connectionErrors.adjustCredentialMissing();
    let token: string | null;
    try {
      token = readApiToken(this.cipher.decrypt(secretEnc));
    } catch {
      token = null;
    }
    if (token === null) throw connectionErrors.credentialInvalid("adjust", "SECRET_UNREADABLE");
    return token;
  }

  private async campaignInstalls(apiToken: string, appTokens: readonly string[]): Promise<AdjustCampaignInstalls[]> {
    const today = this.now().getTime();
    const range = { fromDay: reportDay(today - EVIDENCE_DAYS * DAY_MS), toDay: reportDay(today) };
    const rows: AdjustCampaignInstalls[] = [];
    for (let start = 0; start < appTokens.length; start += TOKENS_PER_REPORT) {
      const group = appTokens.slice(start, start + TOKENS_PER_REPORT);
      const page = await asking(() => this.adjust.fetchCampaignInstalls(apiToken, { appTokens: group, ...range }));
      for (const row of page) rows.push(row);
    }
    return rows;
  }
}
