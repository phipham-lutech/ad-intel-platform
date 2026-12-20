import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

import { LLM_PROVIDER_VALUES } from "./ai-settings.contract";
import { dateTimeProperty, itemList, uuidProperty } from "./common.dto";

export const LLM_KEY_STATUS_VALUES = ["active", "inactive", "cooling", "error"] as const;
export const LLM_KEY_ERROR_CODE_VALUES = [
  "invalid_key",
  "quota_minute",
  "quota_day",
  "model_unavailable",
  "transient",
  "decrypt_failed",
  "test_failed",
] as const;
export const LLM_KEY_SETTABLE_STATUS_VALUES = ["active", "inactive"] as const;

type LlmProviderValue = (typeof LLM_PROVIDER_VALUES)[number];

const MODEL_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$";
const LIMIT_MAX = 10_000_000;

function limitProperty(example: number, optional: boolean): PropertyDecorator {
  const options = { type: Number, minimum: 1, maximum: LIMIT_MAX, example } as const;
  return optional ? ApiPropertyOptional(options) : ApiProperty(options);
}

export class LlmKey {
  @uuidProperty()
  id!: string;

  @ApiProperty({ enum: LLM_PROVIDER_VALUES, enumName: "LlmProvider", example: "gemini" })
  provider!: LlmProviderValue;

  @ApiProperty({ type: String, example: "Gemini chính" })
  label!: string;

  @ApiProperty({ type: String, example: "a1b2", description: "Last four characters of the secret, for display" })
  key_last4!: string;

  @ApiProperty({ type: String, pattern: MODEL_PATTERN, example: "gemini-2.5-flash" })
  model!: string;

  @ApiProperty({ enum: LLM_KEY_STATUS_VALUES, enumName: "LlmKeyStatus", example: "active" })
  status!: (typeof LLM_KEY_STATUS_VALUES)[number];

  @dateTimeProperty(undefined, true)
  cooldown_until!: string | null;

  @ApiProperty({
    enum: LLM_KEY_ERROR_CODE_VALUES,
    enumName: "LlmKeyErrorCode",
    nullable: true,
    example: null,
    description: "Code only, never the provider text",
  })
  last_error_code!: (typeof LLM_KEY_ERROR_CODE_VALUES)[number] | null;

  @dateTimeProperty(undefined, true)
  last_tested_at!: string | null;

  @limitProperty(60, false)
  rpm_limit!: number;

  @limitProperty(1_000_000, false)
  tpm_limit!: number;

  @limitProperty(1500, false)
  rpd_limit!: number;

  @ApiProperty({
    type: Number,
    minimum: 0,
    example: 12,
    description: "Calls today, counted in the provider's quota day",
  })
  used_today!: number;

  @dateTimeProperty()
  created_at!: string;

  @dateTimeProperty()
  updated_at!: string;
}

export const LlmKeyList = itemList(LlmKey, "LlmKeyList");

const SECRET_EXAMPLE = { api_key: "AIza..." };

export class LlmKeyInput {
  @ApiProperty({ enum: LLM_PROVIDER_VALUES, enumName: "LlmProvider", example: "gemini" })
  provider!: LlmProviderValue;

  @ApiProperty({ type: String, minLength: 1, maxLength: 100, example: "Gemini chính" })
  label!: string;

  @ApiPropertyOptional({ type: String, pattern: MODEL_PATTERN, example: "gemini-2.5-flash" })
  model?: string;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    example: SECRET_EXAMPLE,
    description: "Write-only. gemini and openai: api_key. anthropic: base_url, auth_token, optional custom_headers",
    writeOnly: true,
  })
  secret!: Record<string, string>;

  @limitProperty(60, true)
  rpm_limit?: number;

  @limitProperty(1_000_000, true)
  tpm_limit?: number;

  @limitProperty(1500, true)
  rpd_limit?: number;
}

export class LlmKeyUpdate {
  @ApiPropertyOptional({ type: String, minLength: 1, maxLength: 100, example: "Gemini chính" })
  label?: string;

  @ApiPropertyOptional({ type: String, pattern: MODEL_PATTERN, example: "gemini-2.5-flash" })
  model?: string;

  @ApiPropertyOptional({
    enum: LLM_KEY_SETTABLE_STATUS_VALUES,
    enumName: "LlmKeySettableStatus",
    description: "Only an admin can turn a key off or on; cooling and error are set by the system",
  })
  status?: (typeof LLM_KEY_SETTABLE_STATUS_VALUES)[number];

  @limitProperty(60, true)
  rpm_limit?: number;

  @limitProperty(1_000_000, true)
  tpm_limit?: number;

  @limitProperty(1500, true)
  rpd_limit?: number;
}

export class LlmKeySecretInput {
  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    example: SECRET_EXAMPLE,
    description: "Write-only, same fields as when the key was created",
    writeOnly: true,
  })
  secret!: Record<string, string>;
}

export class LlmKeyDraftTestInput {
  @ApiProperty({ enum: LLM_PROVIDER_VALUES, enumName: "LlmProvider", example: "gemini" })
  provider!: LlmProviderValue;

  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    example: SECRET_EXAMPLE,
    writeOnly: true,
  })
  secret!: Record<string, string>;
}

export class LlmKeyDraftTestResult {
  @ApiProperty({ type: Boolean, example: true })
  ok!: boolean;
}
