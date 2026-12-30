import { Inject, Injectable } from "@nestjs/common";

import { MAPPING_EVENT_PUBLISHER } from "./mapping-event.publisher";
import { MAPPING_REPOSITORY } from "./mapping.repository";
import { parseBody } from "../../iam/auth/auth.schemas";
import { connectionErrors } from "../connections.errors";
import { campaignAssignmentSchema, pageQuerySchema, parseId } from "../connections.schemas";
import { decodeOffset, encodeOffset } from "../offset-cursor";

import type { MappingEventPublisher } from "./mapping-event.publisher";
import type { MappingRepository } from "./mapping.repository";
import type { AppScope } from "../../iam/rbac/app-scope";

export interface CampaignAppView {
  campaign_id: string;
  app_id: string;
  app_mapping_source: "platform" | "manual";
}

export interface UnmappedCampaignView {
  id: string;
  platform: string;
  name: string;
  ad_account_name: string;
}

export interface UnmappedCampaignPageView {
  items: UnmappedCampaignView[];
  next_cursor: string | null;
  total: number;
}

const UNMAPPED_LOOKBACK_DAYS = 90;

export type ReconcileOutcome = "applied" | "unchanged" | "conflict_kept_manual" | "campaign_missing" | "app_unknown";

@Injectable()
export class CampaignMappingService {
  constructor(
    @Inject(MAPPING_REPOSITORY) private readonly mappings: MappingRepository,
    @Inject(MAPPING_EVENT_PUBLISHER) private readonly events: MappingEventPublisher,
  ) {}

  // An Unmapped Campaign has no App, so only a scope covering every App may see the list; any other scope gets none.
  async listUnmapped(rawQuery: unknown, scope: AppScope): Promise<UnmappedCampaignPageView> {
    const query = parseBody(pageQuerySchema, rawQuery);
    const offset = decodeOffset(query.cursor);
    if (!scope.allows(null)) return { items: [], next_cursor: null, total: 0 };
    const { rows, total } = await this.mappings.listUnmappedCampaigns(UNMAPPED_LOOKBACK_DAYS, offset, query.limit);
    return {
      items: rows.map((row) => ({
        id: row.id,
        platform: row.platform,
        name: row.name,
        ad_account_name: row.adAccountName,
      })),
      next_cursor: offset + rows.length < total && rows.length > 0 ? encodeOffset(offset + query.limit) : null,
      total,
    };
  }

  // Admin picks an App for a Campaign the platform did not map. A Campaign mapped by the platform is not overridden
  // here (409); one assigned by hand can be moved to another App. An Unmapped Campaign has no App, so only a scope
  // covering every App may see it.
  assign(campaignId: string, body: unknown, scope: AppScope): Promise<CampaignAppView> {
    const id = parseId(campaignId, "id");
    const input = parseBody(campaignAssignmentSchema, body);
    return this.mappings.transaction(async (tx) => {
      const campaign = await tx.lockCampaign(id);
      if (campaign === null || !scope.allows(campaign.appId)) throw connectionErrors.campaignNotFound();
      if (campaign.source === "platform" && campaign.appId !== null) throw connectionErrors.campaignMappedByPlatform();
      if (!scope.allows(input.app_id) || !(await tx.appExists(input.app_id))) throw connectionErrors.appNotFound();
      const view: CampaignAppView = { campaign_id: id, app_id: input.app_id, app_mapping_source: "manual" };
      if (campaign.appId === input.app_id && campaign.source === "manual") return view;

      await tx.setCampaignApp(id, input.app_id, "manual");
      await tx.resolveAlerts(id, ["unmapped_campaign", "app_mapping_conflict"]);
      await this.events.publishMappingChanged({
        campaignId: id,
        previousAppId: campaign.appId,
        appId: input.app_id,
        source: "manual",
      });
      return view;
    });
  }

  // For the structure sync: the platform reports an app_id for a Campaign. A manual assignment always wins; when the
  // platform disagrees with it the manual choice stays and an app_mapping_conflict alert is raised for the admin.
  reconcilePlatformApp(campaignId: string, platformAppId: string | null): Promise<ReconcileOutcome> {
    return this.mappings.transaction(async (tx): Promise<ReconcileOutcome> => {
      const campaign = await tx.lockCampaign(campaignId);
      if (campaign === null) return "campaign_missing";
      if (platformAppId === null || campaign.appId === platformAppId) return "unchanged";
      if (campaign.source === "manual" && campaign.appId !== null) {
        await tx.openConflictAlert({
          campaign_id: campaignId,
          manual_app_id: campaign.appId,
          platform_app_id: platformAppId,
        });
        return "conflict_kept_manual";
      }
      if (!(await tx.appExists(platformAppId))) return "app_unknown";
      await tx.setCampaignApp(campaignId, platformAppId, "platform");
      await tx.resolveAlerts(campaignId, ["unmapped_campaign"]);
      await this.events.publishMappingChanged({
        campaignId,
        previousAppId: campaign.appId,
        appId: platformAppId,
        source: "platform",
      });
      return "applied";
    });
  }
}
