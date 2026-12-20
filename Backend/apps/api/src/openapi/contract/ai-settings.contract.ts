import { ApiProperty } from "@nestjs/swagger";

import { DECIMAL_PATTERN, dateTimeProperty } from "./common.dto";

export const AI_PURPOSE_VALUES = ["EVALUATION_EXPLAIN", "INSIGHT_DRAFT", "CREATIVE_ATTRIBUTES"] as const;
export const LLM_PROVIDER_VALUES = ["gemini", "gemini_gateway", "openai", "anthropic"] as const;
export const LLM_EFFORT_VALUES = ["low", "medium", "high", "xhigh", "max"] as const;

type AiPurpose = (typeof AI_PURPOSE_VALUES)[number];
type LlmProviderValue = (typeof LLM_PROVIDER_VALUES)[number];
type LlmEffortValue = (typeof LLM_EFFORT_VALUES)[number];

const MODEL_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$";
const BUDGET_PATTERN = "^\\d{1,8}(\\.\\d{1,4})?$";

function providerProperty(nullable: boolean): PropertyDecorator {
  return ApiProperty({ enum: LLM_PROVIDER_VALUES, enumName: "LlmProvider", nullable, example: "anthropic" });
}

function modelProperty(nullable: boolean, example: string): PropertyDecorator {
  return ApiProperty({ type: String, pattern: MODEL_PATTERN, nullable, example });
}

const PURPOSE_DESCRIPTION = "Explain an Evaluation, draft Insights or label Creatives";

export class AiPurposeSettingInput {
  @ApiProperty({ enum: AI_PURPOSE_VALUES, enumName: "AiPurpose", description: PURPOSE_DESCRIPTION })
  purpose!: AiPurpose;

  @ApiProperty({
    enum: LLM_PROVIDER_VALUES,
    enumName: "LlmProvider",
    nullable: true,
    example: "anthropic",
    description: "null resets the purpose to the built-in routing",
  })
  provider!: LlmProviderValue | null;

  @modelProperty(true, "claude-sonnet-5-5")
  model!: string | null;

  @ApiProperty({
    enum: LLM_EFFORT_VALUES,
    enumName: "LlmEffort",
    nullable: true,
    example: "low",
    description: "Anthropic output_config.effort; only when provider or fallback_provider is anthropic",
  })
  effort!: LlmEffortValue | null;

  @providerProperty(true)
  fallback_provider!: LlmProviderValue | null;

  @modelProperty(true, "gemini-2.5-flash")
  fallback_model!: string | null;

  @ApiProperty({
    type: String,
    pattern: BUDGET_PATTERN,
    nullable: true,
    required: false,
    example: "5",
    description: "Daily USD limit. Omit to keep it, null to remove it; without one the purpose cannot spend",
  })
  daily_budget_usd?: string | null;
}

export class AiPurposeSetting extends AiPurposeSettingInput {
  @ApiProperty({
    type: String,
    pattern: BUDGET_PATTERN,
    nullable: true,
    required: true,
    example: "5",
    description: "Daily spend limit in USD; null = not set, AI calls of the purpose are refused",
  })
  declare daily_budget_usd: string | null;

  @dateTimeProperty(undefined, true)
  updated_at!: string | null;
}

export class LlmModelOption {
  @providerProperty(false)
  provider!: LlmProviderValue;

  @modelProperty(false, "claude-sonnet-5-5")
  model!: string;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, example: "2" })
  input_usd_per_million_tokens!: string;

  @ApiProperty({ type: String, pattern: DECIMAL_PATTERN, example: "10" })
  output_usd_per_million_tokens!: string;
}

export class AiPurposeSettings {
  @ApiProperty({ type: [AiPurposeSetting], description: "One row per purpose, provider null = built-in routing" })
  items!: AiPurposeSetting[];

  @ApiProperty({
    type: [LlmModelOption],
    description: "Known models and their price; another id is allowed and priced like the most expensive one",
  })
  models!: LlmModelOption[];
}

export class AiPurposeSettingsInput {
  @ApiProperty({ type: [AiPurposeSettingInput], minItems: 1, maxItems: AI_PURPOSE_VALUES.length })
  items!: AiPurposeSettingInput[];
}
