import { Body, Controller, HttpStatus, Param, Query } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";

import { UUID_EXAMPLE } from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import {
  CampaignDetail,
  CampaignListQuery,
  CampaignPage,
  CreativeDetail,
  CreativeListQuery,
  CreativePage,
  Overview,
  OverviewQuery,
} from "./evaluation.dto";
import { RequirePermission } from "../../modules/iam/rbac/access.decorators";

import type { CursorPage } from "./common.dto";
import type { CampaignRow, CreativeRow } from "./evaluation.dto";

const ID_PARAM = { id: { format: "uuid" as const } };

export class AttributeAssignment {
  @ApiProperty({ type: String, example: "hook_type" })
  attribute!: string;

  @ApiProperty({ type: String, example: "question" })
  value!: string;
}

export class CreativeAttributesUpdate {
  @ApiProperty({
    type: () => AttributeAssignment,
    isArray: true,
    description: "Manual values; they win over every other Attribute Source",
  })
  attributes!: AttributeAssignment[];
}

export class CreativeMergeRequest {
  @ApiProperty({ type: String, format: "uuid", example: UUID_EXAMPLE, description: "Creative that is kept" })
  target_id!: string;

  @ApiProperty({ type: String, format: "uuid", isArray: true, example: ["9b0d1c3e-8f6a-4d2b-b1c4-7e5f3a2d1c0b"] })
  source_ids!: string[];
}

export class CreativeSplitRequest {
  @ApiProperty({
    type: String,
    format: "uuid",
    isArray: true,
    example: ["6a1f2e3d-4c5b-4a69-8877-665544332211"],
    description: "Platform Media moved to a new Creative",
  })
  platform_media_ids!: string[];
}

@ContractTag("analytics")
@Controller()
export class AnalyticsContractController {
  @RequirePermission("overview.view")
  @Endpoint.get("overview", { operationId: "getOverview", summary: "KPIs and daily series", response: Overview })
  overview(@Query() query: OverviewQuery): Overview {
    return notImplemented({ query });
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns", { operationId: "listCampaigns", summary: "Campaigns", response: CampaignPage })
  listCampaigns(@Query() query: CampaignListQuery): CursorPage<CampaignRow> {
    return notImplemented({ query });
  }

  @RequirePermission("campaigns.view")
  @Endpoint.get("campaigns/:id", {
    operationId: "getCampaign",
    summary: "Campaign with Gate, Score, Cohort curve and Velocity",
    response: CampaignDetail,
    params: ID_PARAM,
  })
  getCampaign(@Param("id") id: string): CampaignDetail {
    return notImplemented({ id });
  }
}

@ContractTag("creatives")
@Controller("creatives")
export class CreativesContractController {
  @RequirePermission("creatives.view")
  @Endpoint.get("", { operationId: "listCreatives", summary: "Creatives", response: CreativePage })
  listCreatives(@Query() query: CreativeListQuery): CursorPage<CreativeRow> {
    return notImplemented({ query });
  }

  @RequirePermission("creatives.merge_split")
  @Endpoint.post("merge", {
    operationId: "mergeCreatives",
    summary: "Merge Creatives into one Creative Identity",
    response: CreativeDetail,
    status: HttpStatus.OK,
  })
  merge(@Body() body: CreativeMergeRequest): CreativeDetail {
    return notImplemented({ body });
  }

  @RequirePermission("creatives.view")
  @Endpoint.get(":id", {
    operationId: "getCreative",
    summary: "Creative with Attributes, Platform Media and Evaluations",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  getCreative(@Param("id") id: string): CreativeDetail {
    return notImplemented({ id });
  }

  @RequirePermission("creatives.edit_attributes")
  @Endpoint.put(":id/attributes", {
    operationId: "updateCreativeAttributes",
    summary: "Set manual Creative Attributes",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  updateAttributes(@Param("id") id: string, @Body() body: CreativeAttributesUpdate): CreativeDetail {
    return notImplemented({ id, body });
  }

  @RequirePermission("creatives.merge_split")
  @Endpoint.post(":id/split", {
    operationId: "splitCreative",
    summary: "Move Platform Media to a new Creative",
    response: CreativeDetail,
    params: ID_PARAM,
  })
  split(@Param("id") id: string, @Body() body: CreativeSplitRequest): CreativeDetail {
    return notImplemented({ id, body });
  }
}
