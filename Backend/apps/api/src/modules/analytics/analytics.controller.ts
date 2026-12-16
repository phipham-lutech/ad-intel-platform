import { Controller, Param, Query } from "@nestjs/common";

import { CampaignDetailQuery } from "./analytics.dto";
import { AnalyticsService } from "./analytics.service";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import {
  CampaignDetail,
  CampaignListQuery,
  CampaignPage,
  CreativeListQuery,
  CreativePage,
  Overview,
  OverviewQuery,
} from "../../openapi/contract/evaluation.dto";
import { CountryReport, DailyReport } from "../../openapi/contract/report.dto";
import { RequirePermission } from "../iam/rbac/access.decorators";
import { CurrentAccess } from "../iam/rbac/current-access";

import type { Plain } from "./analytics.types";
import type { CursorPage } from "../../openapi/contract/common.dto";
import type { CampaignRow, CreativeRow } from "../../openapi/contract/evaluation.dto";
import type {
  CountryReport as CountryReportBody,
  DailyReport as DailyReportBody,
} from "../../openapi/contract/report.dto";
import type { AccessContext } from "../iam/rbac/access-context";

const ID_PARAM = { id: { format: "uuid" as const } };

@ContractTag("analytics")
@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @RequirePermission("overview.view")
  @Endpoint.get("overview", { operationId: "getOverview", summary: "KPIs and daily series", response: Overview })
  overview(@CurrentAccess() access: AccessContext, @Query() query: OverviewQuery): Promise<Plain<Overview>> {
    return this.analytics.overview(access.appScope, query);
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns", { operationId: "listCampaigns", summary: "Campaigns", response: CampaignPage })
  listCampaigns(
    @CurrentAccess() access: AccessContext,
    @Query() query: CampaignListQuery,
  ): Promise<CursorPage<Plain<CampaignRow>>> {
    return this.analytics.listCampaigns(access.appScope, query);
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns/:id", {
    operationId: "getCampaign",
    summary: "Campaign with Gate, Score, Cohort curve and Velocity",
    response: CampaignDetail,
    params: ID_PARAM,
  })
  getCampaign(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: CampaignDetailQuery,
  ): Promise<Plain<CampaignDetail>> {
    return this.analytics.getCampaign(access.appScope, id, query);
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns/:id/daily", {
    operationId: "getCampaignDaily",
    summary: "Campaign figures per day with revenue D0 and Dn by stream",
    response: DailyReport,
    params: ID_PARAM,
  })
  getCampaignDaily(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: CampaignDetailQuery,
  ): Promise<Plain<DailyReportBody>> {
    return this.analytics.campaignDaily(access.appScope, id, query);
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns/:id/countries", {
    operationId: "getCampaignCountries",
    summary: "Campaign figures per country",
    response: CountryReport,
    params: ID_PARAM,
  })
  getCampaignCountries(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: CampaignDetailQuery,
  ): Promise<Plain<CountryReportBody>> {
    return this.analytics.campaignCountries(access.appScope, id, query);
  }
}

@ContractTag("creatives")
@Controller("creatives")
export class CreativesController {
  constructor(private readonly analytics: AnalyticsService) {}

  @RequirePermission("creatives.view")
  @Endpoint.get("", { operationId: "listCreatives", summary: "Creatives", response: CreativePage })
  listCreatives(
    @CurrentAccess() access: AccessContext,
    @Query() query: CreativeListQuery,
  ): Promise<CursorPage<Plain<CreativeRow>>> {
    return this.analytics.listCreatives(access.appScope, query);
  }

  @RequirePermission("creatives.view")
  @Endpoint.get(":id/daily", {
    operationId: "getCreativeDaily",
    summary: "Creative figures per day; revenue stays pending while Adjust has no Creative level",
    response: DailyReport,
    params: ID_PARAM,
  })
  getCreativeDaily(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: CampaignDetailQuery,
  ): Promise<Plain<DailyReportBody>> {
    return this.analytics.creativeDaily(access.appScope, id, query);
  }
}
