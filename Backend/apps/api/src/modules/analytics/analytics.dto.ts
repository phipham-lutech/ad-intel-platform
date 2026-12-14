import { ApiPropertyOptional } from "@nestjs/swagger";

export class CampaignDetailQuery {
  @ApiPropertyOptional({
    type: String,
    format: "date",
    example: "2026-11-13",
    description: "Start of the range of the Totals, trend and Cohort curve. Default: 30 days ending today (UTC+7)",
  })
  from?: string;

  @ApiPropertyOptional({ type: String, format: "date", example: "2026-12-12", description: "Required with from" })
  to?: string;
}
