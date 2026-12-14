import { Controller, Param } from "@nestjs/common";
import { ApiProperty } from "@nestjs/swagger";

import { UUID_EXAMPLE } from "./common.dto";
import { ContractTag, Endpoint, notImplemented } from "./endpoint";
import { CreativeDetail } from "./evaluation.dto";
import { RequirePermission } from "../../modules/iam/rbac/access.decorators";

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

@ContractTag("creatives")
@Controller("creatives")
export class CreativesContractController {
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
}
