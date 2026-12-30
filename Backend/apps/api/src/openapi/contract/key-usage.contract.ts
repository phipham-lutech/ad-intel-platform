import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { CREDENTIAL_PROVIDER_VALUES } from "./catalog.contract";
import { dateProperty, dateTimeProperty, itemList, uuidProperty } from "./common.dto";

const KEY_TYPE_VALUES = ["platform", "ai"] as const;
const KEY_STATUS_VALUES = ["active", "error", "disabled", "cooling", "inactive"] as const;

function requestsProperty(example: number): PropertyDecorator {
  return ApiProperty({
    type: Number,
    minimum: 0,
    nullable: true,
    example,
    description: "Null when the requests of that time were not counted",
  });
}

function countedFromProperty(): PropertyDecorator {
  return ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    example: "2026-12-12",
    description: "First day (Asia/Ho_Chi_Minh) whose requests were counted",
  });
}

export class KeyUsage {
  @uuidProperty()
  id!: string;

  @ApiProperty({ enum: KEY_TYPE_VALUES, enumName: "KeyType", example: "platform" })
  type!: (typeof KEY_TYPE_VALUES)[number];

  @ApiProperty({ enum: CREDENTIAL_PROVIDER_VALUES, enumName: "CredentialProvider", example: "meta" })
  provider!: (typeof CREDENTIAL_PROVIDER_VALUES)[number];

  @ApiProperty({ type: String, nullable: true, example: "Meta system user" })
  label!: string | null;

  @ApiProperty({ enum: KEY_STATUS_VALUES, enumName: "KeyStatus", example: "active" })
  status!: (typeof KEY_STATUS_VALUES)[number];

  @ApiProperty({ type: String, nullable: true, example: null })
  last_error_code!: string | null;

  @dateTimeProperty(undefined, true)
  cooldown_until!: string | null;

  @countedFromProperty()
  counted_from!: string | null;

  @requestsProperty(1240)
  requests_today!: number | null;

  @requestsProperty(1812)
  requests_yesterday!: number | null;

  @requestsProperty(12_480)
  requests_last_7_days!: number | null;
}

export const KeyUsageList = itemList(KeyUsage, "KeyUsageList");

export class KeyRequestDaysQuery {
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 90, default: 30, example: 30 })
  days?: number;
}

export class KeyRequestDay {
  @dateProperty()
  date!: string;

  @requestsProperty(1240)
  requests!: number | null;
}

export class KeyRequestDays {
  @countedFromProperty()
  counted_from!: string | null;

  @ApiProperty({ type: () => KeyRequestDay, isArray: true })
  days!: KeyRequestDay[];
}
