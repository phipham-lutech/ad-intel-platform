import { Controller, Param, Query } from "@nestjs/common";

import { CampaignDetailQuery } from "./analytics.dto";
import { AnalyticsService } from "./analytics.service";
import {
  AttributePerformance,
  AttributePerformanceQuery,
  CreativeCost,
  CreativeCostQuery,
  WinningPattern,
  WinningPatternQuery,
} from "../../openapi/contract/creative-intelligence.dto";
import { ContractTag, Endpoint } from "../../openapi/contract/endpoint";
import {
  CampaignDetail,
  CampaignListQuery,
  CampaignPage,
  CreativeListQuery,
  CreativePage,
  CreativeSummary,
  CreativeSummaryQuery,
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
  @Endpoint.get("summary", {
    operationId: "getCreativeSummary",
    summary: "Counts over every Creative with Delivery in the range",
    response: CreativeSummary,
  })
  getCreativeSummary(
    @CurrentAccess() access: AccessContext,
    @Query() query: CreativeSummaryQuery,
  ): Promise<Plain<CreativeSummary>> {
    return this.analytics.creativeSummary(access.appScope, query);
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

// Creative Attribute Intelligence (ADR 0014): what kinds of Creative do well, over the App Scope or inside one App.
@ContractTag("creatives")
@Controller()
export class CreativeIntelligenceController {
  constructor(private readonly analytics: AnalyticsService) {}

  @RequirePermission("creatives.view")
  @Endpoint.get("creative-attributes/performance", {
    operationId: "getAttributePerformance",
    summary: "Spend, ROAS and the other figures summed per Creative Attribute value",
    response: AttributePerformance,
  })
  attributePerformance(
    @CurrentAccess() access: AccessContext,
    @Query() query: AttributePerformanceQuery,
  ): Promise<Plain<AttributePerformance>> {
    return this.analytics.attributePerformance(access.appScope, query);
  }

  @RequirePermission("creatives.view")
  @Endpoint.get("apps/:id/winning-pattern", {
    operationId: "getWinningPattern",
    summary: "Creative Attribute values the Top Creatives of an App share more often than all its Creatives",
    response: WinningPattern,
    params: ID_PARAM,
  })
  winningPattern(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: WinningPatternQuery,
  ): Promise<Plain<WinningPattern>> {
    return this.analytics.winningPattern(access.appScope, id, query);
  }

  @RequirePermission("creatives.view")
  @Endpoint.get("apps/:id/creative-cost", {
    operationId: "getCreativeCost",
    summary: "Which kinds of Creative of an App get cheaper installs, by the numbers of one Ad Platform",
    response: CreativeCost,
    params: ID_PARAM,
  })
  creativeCost(
    @CurrentAccess() access: AccessContext,
    @Param("id") id: string,
    @Query() query: CreativeCostQuery,
  ): Promise<Plain<CreativeCost>> {
    return this.analytics.creativeCost(access.appScope, id, query);
  }
}
