import { LLM_EFFORTS, LLM_MODEL_CATALOG, LLM_PROVIDERS, LLM_PURPOSES } from "@adintel/llm-gateway";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { AI_PURPOSE_SETTINGS_REPOSITORY } from "./ai-purpose-settings.repository";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";
import { CONNECTIONS_CLOCK } from "../connections.tokens";

import type {
  AiPurposeSettingChange,
  AiPurposeSettingRecord,
  AiPurposeSettingsRepository,
} from "./ai-purpose-settings.repository";
import type { AuditRecorder } from "../../iam/audit/audit.context";
import type { Clock } from "../connections.tokens";
import type { LlmEffort, LlmProvider, LlmPurpose } from "@adintel/llm-gateway";

const PERMISSION = "connections.manage";
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export interface AiPurposeSettingView {
  purpose: LlmPurpose;
  provider: LlmProvider | null;
  model: string | null;
  effort: LlmEffort | null;
  fallback_provider: LlmProvider | null;
  fallback_model: string | null;
  updated_at: string | null;
}

export interface LlmModelOptionView {
  provider: LlmProvider;
  model: string;
  input_usd_per_million_tokens: string;
  output_usd_per_million_tokens: string;
}

export interface AiPurposeSettingsView {
  items: AiPurposeSettingView[];
  models: LlmModelOptionView[];
}

const modelSchema = z.string().trim().regex(MODEL_ID);

const itemSchema = z
  .object({
    purpose: z.enum(LLM_PURPOSES),
    provider: z.enum(LLM_PROVIDERS).nullable(),
    model: modelSchema.nullable(),
    effort: z.enum(LLM_EFFORTS).nullable(),
    fallback_provider: z.enum(LLM_PROVIDERS).nullable(),
    fallback_model: modelSchema.nullable(),
  })
  .strict();

const bodySchema = z.object({ items: z.array(itemSchema).min(1).max(LLM_PURPOSES.length) }).strict();

type Item = z.output<typeof itemSchema>;

function toChange(item: Item, index: number): AiPurposeSettingChange {
  const at = (field: string): string => `items.${String(index)}.${field}`;
  if (item.provider === null) {
    for (const field of ["model", "effort", "fallback_provider", "fallback_model"] as const) {
      if (item[field] !== null) throw authErrors.validation(at(field));
    }
    return { purpose: item.purpose, route: null };
  }
  if (item.model === null) throw authErrors.validation(at("model"));
  if ((item.fallback_provider === null) !== (item.fallback_model === null)) {
    throw authErrors.validation(at(item.fallback_provider === null ? "fallback_provider" : "fallback_model"));
  }
  const fallback =
    item.fallback_provider === null || item.fallback_model === null
      ? null
      : { provider: item.fallback_provider, model: item.fallback_model };
  if (fallback !== null && fallback.provider === item.provider && fallback.model === item.model) {
    throw authErrors.validation(at("fallback_model"));
  }
  const usesAnthropic = item.provider === "anthropic" || fallback?.provider === "anthropic";
  if (item.effort !== null && !usesAnthropic) throw authErrors.validation(at("effort"));
  return {
    purpose: item.purpose,
    route: { provider: item.provider, model: item.model, effort: item.effort, fallback },
  };
}

export function parseAiPurposeSettings(body: unknown): AiPurposeSettingChange[] {
  const parsed = parseBody(bodySchema, body);
  const seen = new Set<LlmPurpose>();
  return parsed.items.map((item, index) => {
    if (seen.has(item.purpose)) throw authErrors.validation(`items.${String(index)}.purpose`);
    seen.add(item.purpose);
    return toChange(item, index);
  });
}

function toView(purpose: LlmPurpose, record: AiPurposeSettingRecord | undefined): AiPurposeSettingView {
  return {
    purpose,
    provider: record?.provider ?? null,
    model: record?.model ?? null,
    effort: record?.effort ?? null,
    fallback_provider: record?.fallback?.provider ?? null,
    fallback_model: record?.fallback?.model ?? null,
    updated_at: record === undefined ? null : record.updatedAt.toISOString(),
  };
}

const MODEL_OPTIONS: LlmModelOptionView[] = LLM_MODEL_CATALOG.map((entry) => ({
  provider: entry.provider,
  model: entry.model,
  input_usd_per_million_tokens: entry.inputUsdPerMillionTokens,
  output_usd_per_million_tokens: entry.outputUsdPerMillionTokens,
}));

// Which model each AI purpose uses. The workers and the API re-read these rows at most once a minute.
@Injectable()
export class AiPurposeSettingsService {
  constructor(
    @Inject(AI_PURPOSE_SETTINGS_REPOSITORY) private readonly repository: AiPurposeSettingsRepository,
    @Inject(CONNECTIONS_CLOCK) private readonly now: Clock,
  ) {}

  async read(): Promise<AiPurposeSettingsView> {
    const records = await this.repository.list();
    const byPurpose = new Map(records.map((record) => [record.purpose, record]));
    return {
      items: LLM_PURPOSES.map((purpose) => toView(purpose, byPurpose.get(purpose))),
      models: MODEL_OPTIONS,
    };
  }

  async update(body: unknown, actorId: string, audit: AuditRecorder): Promise<AiPurposeSettingsView> {
    const changes = parseAiPurposeSettings(body);
    const before = await this.read();
    await this.repository.apply(changes, actorId, this.now());
    const after = await this.read();
    audit({
      permission: PERMISSION,
      entityId: changes.map((change) => change.purpose).join(","),
      before: { items: before.items },
      after: { items: after.items },
    });
    return after;
  }
}
