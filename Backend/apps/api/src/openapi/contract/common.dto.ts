import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import type { Type } from "@nestjs/common";

export const OS_VALUES = ["android", "ios"] as const;
export type Os = (typeof OS_VALUES)[number];

export const LABEL_VALUES = ["learning", "candidate", "winner", "fatigued", "underperform"] as const;
export type Label = (typeof LABEL_VALUES)[number];

export const COHORT_AGE_VALUES = ["d0", "d1", "d3", "d7", "d14", "d30"] as const;
export type CohortAge = (typeof COHORT_AGE_VALUES)[number];

export const SORT_ORDER_VALUES = ["asc", "desc"] as const;
export type SortOrder = (typeof SORT_ORDER_VALUES)[number];

export const UUID_EXAMPLE = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";
export const DECIMAL_PATTERN = "^-?\\d+(\\.\\d+)?$";

export function uuidProperty(example: string = UUID_EXAMPLE): PropertyDecorator {
  return ApiProperty({ type: String, format: "uuid", example });
}

export function decimalProperty(example: string, nullable = false): PropertyDecorator {
  return ApiProperty({ type: String, pattern: DECIMAL_PATTERN, example, nullable });
}

export function dateProperty(example = "2026-12-12"): PropertyDecorator {
  return ApiProperty({ type: String, format: "date", example });
}

export function dateTimeProperty(example = "2026-12-13T09:15:00+07:00", nullable = false): PropertyDecorator {
  return ApiProperty({ type: String, format: "date-time", example: nullable ? null : example, nullable });
}

export function osProperty(): PropertyDecorator {
  return ApiProperty({ enum: OS_VALUES, enumName: "Os", example: "android" });
}

export function labelProperty(nullable = false): PropertyDecorator {
  return ApiProperty({ enum: LABEL_VALUES, enumName: "Label", example: "candidate", nullable });
}

export function platformProperty(): PropertyDecorator {
  return ApiProperty({ type: String, pattern: "^[a-z][a-z0-9_]*$", example: "meta" });
}

export class ErrorResponse {
  @ApiProperty({ type: String, pattern: "^[A-Z][A-Z0-9_]*$", example: "VALIDATION_FAILED" })
  code!: string;

  @ApiPropertyOptional({
    type: "object",
    additionalProperties: true,
    example: { field: "email" },
    description: "Values interpolated by the Frontend i18n message for this code",
  })
  params?: Record<string, unknown>;
}

export class CursorQuery {
  @ApiPropertyOptional({ type: String, description: "Opaque cursor from next_cursor of the previous page" })
  cursor?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 200, default: 50 })
  limit?: number;
}

export class DateRangeQuery extends CursorQuery {
  @ApiProperty({ type: String, format: "date", example: "2026-11-13" })
  from!: string;

  @ApiProperty({ type: String, format: "date", example: "2026-12-12" })
  to!: string;
}

export class ScopeFilterQuery extends DateRangeQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  app_id?: string;

  @ApiPropertyOptional({ enum: OS_VALUES, enumName: "Os" })
  os?: Os;

  @ApiPropertyOptional({ type: String, example: "meta" })
  platform?: string;
}

export class Metric {
  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, nullable: true, example: "1.2345" })
  value!: string | null;

  @ApiProperty({ type: Boolean, example: false, description: "An input is still Pending; render as a dash" })
  pending!: boolean;
}

export interface CursorPage<T> {
  items: T[];
  next_cursor: string | null;
}

export function cursorPage<T>(item: Type<T>, name: string): Type<CursorPage<T>> {
  class Page implements CursorPage<T> {
    @ApiProperty({ type: () => item, isArray: true })
    items!: T[];

    @ApiProperty({ type: String, nullable: true, example: null })
    next_cursor!: string | null;
  }
  Object.defineProperty(Page, "name", { value: name });
  return Page;
}

export interface ItemList<T> {
  items: T[];
}

export function itemList<T>(item: Type<T>, name: string): Type<ItemList<T>> {
  class List implements ItemList<T> {
    @ApiProperty({ type: () => item, isArray: true })
    items!: T[];
  }
  Object.defineProperty(List, "name", { value: name });
  return List;
}
