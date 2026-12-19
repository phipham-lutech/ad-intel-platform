import { z } from "zod";

import { parseCustomHeaders } from "./adapters/anthropic";
import { pricingKey } from "./config";
import { LlmConfigError } from "./errors";
import { createLlmGateway } from "./gateway";
import type { LlmKeyStore } from "./key-store";
import { LLM_PROVIDER_ORDER, priceOf } from "./models";
import { LLM_EFFORTS, LLM_PROVIDERS, LLM_PURPOSES, silentLogger } from "./types";

import type { LlmGatewayConfig, LlmModelRef, LlmPurposeConfig } from "./config";
import type { AnthropicConnection, DefaultLlmGateway } from "./gateway";
import type { AiBudgetStore, AiRunStore, VerifierResult } from "./ledger";
import type { SqlExecutor } from "./sql-store";
import type {
  FetchLike,
  LlmEffort,
  LlmGateway,
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmLogger,
  LlmProvider,
  LlmPurpose,
} from "./types";

export interface LlmCredentials {
  readonly gemini?: string;
  readonly openai?: string;
  readonly anthropic?: AnthropicConnection;
}

// One row of ai_purpose_settings: which model a purpose uses, chosen in Settings.
export interface LlmPurposeSetting extends LlmModelRef {
  readonly purpose: LlmPurpose;
  readonly effort: LlmEffort | null;
  readonly fallback: LlmModelRef | null;
}

export interface LlmSettings {
  readonly credentials: LlmCredentials;
  readonly purposes: readonly LlmPurposeSetting[];
}

export interface LlmSettingsSource {
  load(): Promise<LlmSettings>;
}

export const EMPTY_LLM_SETTINGS: LlmSettings = { credentials: {}, purposes: [] };

export const emptyLlmSettingsSource: LlmSettingsSource = { load: () => Promise.resolve(EMPTY_LLM_SETTINGS) };

// A credential saved in Settings wins over the env key of the same provider.
export function mergeLlmCredentials(saved: LlmCredentials, env: LlmCredentials): LlmCredentials {
  const gemini = saved.gemini ?? env.gemini;
  const openai = saved.openai ?? env.openai;
  const anthropic = saved.anthropic ?? env.anthropic;
  return {
    ...(gemini === undefined ? {} : { gemini }),
    ...(openai === undefined ? {} : { openai }),
    ...(anthropic === undefined ? {} : { anthropic }),
  };
}

export function availableLlmProviders(credentials: LlmCredentials): LlmProvider[] {
  return LLM_PROVIDER_ORDER.filter((provider) => credentials[provider] !== undefined);
}

// Overlays the saved purpose settings on a base config. A setting whose provider has no credential is skipped (the base
// route stays), a fallback without a credential is dropped; each skip comes back as a warning without any secret.
export function applyPurposeSettings(
  base: LlmGatewayConfig,
  settings: readonly LlmPurposeSetting[],
  available: ReadonlySet<LlmProvider>,
): { config: LlmGatewayConfig; warnings: string[] } {
  const warnings: string[] = [];
  const purposes: Record<LlmPurpose, LlmPurposeConfig> = { ...base.purposes };
  const pricing = { ...base.pricing };
  for (const setting of settings) {
    if (!available.has(setting.provider)) {
      warnings.push(`purpose ${setting.purpose}: provider ${setting.provider} has no credential, using the default`);
      continue;
    }
    let fallback = setting.fallback;
    if (fallback !== null && !available.has(fallback.provider)) {
      warnings.push(`purpose ${setting.purpose}: fallback ${fallback.provider} has no credential, dropped`);
      fallback = null;
    }
    if (fallback !== null && pricingKey(fallback) === pricingKey(setting)) fallback = null;
    const refs: LlmModelRef[] = fallback === null ? [setting] : [setting, fallback];
    const usesAnthropic = refs.some((ref) => ref.provider === "anthropic");
    const current = base.purposes[setting.purpose];
    purposes[setting.purpose] = {
      provider: setting.provider,
      model: setting.model,
      ...(fallback === null ? {} : { fallback: { provider: fallback.provider, model: fallback.model } }),
      ...(current.temperature === undefined ? {} : { temperature: current.temperature }),
      ...(usesAnthropic && setting.effort !== null ? { effort: setting.effort } : {}),
      maxTokens: current.maxTokens,
      promptVersion: current.promptVersion,
    };
    for (const ref of refs) pricing[pricingKey(ref)] ??= priceOf(ref);
  }
  return { config: { purposes, pricing }, warnings };
}

export type LlmBaseConfig = (providers: readonly [LlmProvider, ...LlmProvider[]]) => LlmGatewayConfig;

export interface RefreshingLlmGatewayOptions {
  readonly source: LlmSettingsSource;
  readonly envCredentials: LlmCredentials;
  readonly baseConfig: LlmBaseConfig;
  readonly runs: AiRunStore;
  readonly budgets: AiBudgetStore;
  readonly logger?: LlmLogger;
  readonly fetch?: FetchLike;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
  readonly ttlMs?: number;
  /** Kho key trong DB (ADR 0016). Provider có khoá ở đây dùng được dù không có credential cũ. */
  readonly keys?: LlmKeyStore;
}

export const LLM_SETTINGS_TTL_MS = 60_000;

interface Snapshot {
  readonly loadedAt: number;
  readonly gateway: DefaultLlmGateway | null;
}

// Rebuilds the gateway from the saved credentials and purpose settings at most once per ttl, so a change made in
// Settings applies without a restart. When the settings cannot be read the last gateway stays; before any read
// succeeded the env keys and the built-in routing apply.
export class RefreshingLlmGateway implements LlmGateway {
  private snapshot: Snapshot | null = null;
  private pending: Promise<DefaultLlmGateway | null> | null = null;
  private lastNotice = "";
  // The base config is built once per provider set, so a warning it logs is not repeated on every refresh.
  private readonly bases = new Map<string, LlmGatewayConfig>();
  private readonly logger: LlmLogger;
  private readonly ttlMs: number;
  private readonly clock: () => number;

  constructor(private readonly options: RefreshingLlmGatewayOptions) {
    this.logger = options.logger ?? silentLogger;
    this.ttlMs = options.ttlMs ?? LLM_SETTINGS_TTL_MS;
    const now = options.now;
    this.clock = now === undefined ? () => Date.now() : () => now().getTime();
  }

  async generate<T>(request: LlmGenerateRequest<T>): Promise<LlmGenerateResult<T>> {
    const gateway = await this.current();
    if (gateway === null) throw new LlmConfigError("Chưa cấu hình provider AI nào (Settings → Kết nối hoặc env).");
    return gateway.generate(request);
  }

  async recordVerifierResult(runId: string, result: VerifierResult): Promise<void> {
    await this.options.runs.markVerifierResult(runId, result);
  }

  async configured(): Promise<boolean> {
    return (await this.current()) !== null;
  }

  private async current(): Promise<DefaultLlmGateway | null> {
    const snapshot = this.snapshot;
    if (snapshot !== null && this.clock() - snapshot.loadedAt < this.ttlMs) return snapshot.gateway;
    this.pending ??= this.refresh().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async refresh(): Promise<DefaultLlmGateway | null> {
    let settings: LlmSettings;
    let pooled: readonly LlmProvider[];
    try {
      settings = await this.options.source.load();
      pooled = this.options.keys === undefined ? [] : await this.options.keys.pooledProviders();
    } catch {
      this.notice("llm settings could not be read; keeping the previous model routing");
      if (this.snapshot !== null) {
        this.snapshot = { loadedAt: this.clock(), gateway: this.snapshot.gateway };
        return this.snapshot.gateway;
      }
      settings = EMPTY_LLM_SETTINGS;
      pooled = [];
    }
    const gateway = this.build(settings, pooled);
    this.snapshot = { loadedAt: this.clock(), gateway };
    return gateway;
  }

  private build(settings: LlmSettings, pooled: readonly LlmProvider[]): DefaultLlmGateway | null {
    const credentials = mergeLlmCredentials(settings.credentials, this.options.envCredentials);
    const [first, ...rest] = LLM_PROVIDER_ORDER.filter((p) => credentials[p] !== undefined || pooled.includes(p));
    if (first === undefined) {
      this.notice("no LLM provider is configured");
      return null;
    }
    const base = this.baseFor([first, ...rest]);
    const applied = applyPurposeSettings(base, settings.purposes, new Set([first, ...rest]));
    try {
      const gateway = this.create(applied.config, credentials, pooled);
      this.notice(applied.warnings.join("; "));
      return gateway;
    } catch (error) {
      if (!(error instanceof LlmConfigError)) throw error;
      this.notice(`saved AI model settings are invalid (${error.message}); using the default routing`);
      return this.create(base, credentials, pooled);
    }
  }

  private baseFor(providers: readonly [LlmProvider, ...LlmProvider[]]): LlmGatewayConfig {
    const key = providers.join(",");
    const cached = this.bases.get(key);
    if (cached !== undefined) return cached;
    const built = this.options.baseConfig(providers);
    this.bases.set(key, built);
    return built;
  }

  private create(config: LlmGatewayConfig, credentials: LlmCredentials, pooled: readonly LlmProvider[]): DefaultLlmGateway {
    const { options } = this;
    return createLlmGateway({
      config,
      apiKeys: {
        ...(credentials.gemini === undefined ? {} : { gemini: credentials.gemini }),
        ...(credentials.openai === undefined ? {} : { openai: credentials.openai }),
      },
      ...(credentials.anthropic === undefined ? {} : { anthropic: credentials.anthropic }),
      runs: options.runs,
      budgets: options.budgets,
      logger: this.logger,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.keys === undefined ? {} : { keys: options.keys }),
      pooledProviders: pooled,
    });
  }

  // Logged once per change, not on every refresh.
  private notice(message: string): void {
    if (message === this.lastNotice) return;
    this.lastNotice = message;
    if (message !== "") this.logger.warn(message);
  }
}

const apiKeySecretSchema = z.object({ api_key: z.string().min(1) });
const anthropicSecretSchema = z.object({
  base_url: z.url(),
  auth_token: z.string().min(1),
  custom_headers: z.string().optional(),
});

const purposeRowSchema = z.object({
  purpose: z.enum(LLM_PURPOSES),
  provider: z.enum(LLM_PROVIDERS),
  model: z.string().min(1),
  effort: z.enum(LLM_EFFORTS).nullable(),
  fallback_provider: z.enum(LLM_PROVIDERS).nullable(),
  fallback_model: z.string().min(1).nullable(),
});

const CREDENTIALS_SQL = `
SELECT DISTINCT ON (platform_code) platform_code, secret_enc
  FROM credentials
 WHERE platform_code IN ('gemini', 'openai', 'anthropic') AND status = 'active'
 ORDER BY platform_code, COALESCE(rotated_at, created_at) DESC`;

const PURPOSES_SQL = `
SELECT purpose, provider, model, effort, fallback_provider, fallback_model
  FROM ai_purpose_settings
 ORDER BY purpose`;

export function anthropicConnectionOf(secret: unknown): AnthropicConnection | null {
  const parsed = anthropicSecretSchema.safeParse(secret);
  if (!parsed.success) return null;
  try {
    return {
      baseUrl: parsed.data.base_url.replace(/\/+$/, ""),
      authToken: parsed.data.auth_token,
      customHeaders: parseCustomHeaders(parsed.data.custom_headers),
    };
  } catch {
    return null;
  }
}

// Reads the active LLM credentials (saved by the api's credentials module, encrypted with CREDENTIAL_ENCRYPTION_KEY)
// and ai_purpose_settings. A secret that cannot be decrypted or parsed counts as no credential; nothing of it is
// logged. Without `decrypt` only the purpose settings are read.
export class SqlLlmSettingsSource implements LlmSettingsSource {
  constructor(
    private readonly executor: SqlExecutor,
    private readonly decrypt: ((stored: string) => string) | null,
  ) {}

  async load(): Promise<LlmSettings> {
    const purposes = await this.executor.query(PURPOSES_SQL, []);
    return { credentials: await this.credentials(), purposes: purposes.rows.flatMap(toPurposeSetting) };
  }

  private async credentials(): Promise<LlmCredentials> {
    if (this.decrypt === null) return {};
    const result = await this.executor.query(CREDENTIALS_SQL, []);
    const found: { gemini?: string; openai?: string; anthropic?: AnthropicConnection } = {};
    for (const row of result.rows) {
      const secret = this.open(row.secret_enc);
      if (row.platform_code === "anthropic") {
        const connection = anthropicConnectionOf(secret);
        if (connection !== null) found.anthropic = connection;
        continue;
      }
      const key = apiKeySecretSchema.safeParse(secret);
      if (!key.success) continue;
      if (row.platform_code === "gemini") found.gemini = key.data.api_key;
      if (row.platform_code === "openai") found.openai = key.data.api_key;
    }
    return found;
  }

  private open(stored: unknown): unknown {
    if (typeof stored !== "string" || this.decrypt === null) return null;
    try {
      return JSON.parse(this.decrypt(stored)) as unknown;
    } catch {
      return null;
    }
  }
}

function toPurposeSetting(row: Readonly<Record<string, unknown>>): LlmPurposeSetting[] {
  const parsed = purposeRowSchema.safeParse(row);
  if (!parsed.success) return [];
  const { purpose, provider, model, effort, fallback_provider: fallbackProvider } = parsed.data;
  const fallbackModel = parsed.data.fallback_model;
  const fallback =
    fallbackProvider === null || fallbackModel === null ? null : { provider: fallbackProvider, model: fallbackModel };
  return [{ purpose, provider, model, effort, fallback }];
}
