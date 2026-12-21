import { AnthropicAdapter } from "./adapters/anthropic";
import { GeminiAdapter } from "./adapters/gemini";
import { OpenAiAdapter } from "./adapters/openai";
import { validateConfig, pricingKey } from "./config";
import { formatMicroUsd, parseMicroUsd, tokenCostMicroUsd } from "./decimal";
import { LlmBudgetExceededError, LlmConfigError, LlmProviderError, LlmUnavailableError } from "./errors";
import { decideAfterFailure, nextMidnightInZone, pickPoolKey, QUOTA_DAY_ZONE } from "./key-pool";
import { LlmKeySecretError } from "./key-store";
import { redactingLogger } from "./redact";
import { silentLogger } from "./types";

import type { LlmGatewayConfig, LlmModelRef, LlmPurposeConfig } from "./config";
import type { LlmAttemptFailure, ProviderFailureReason } from "./errors";
import type { KeyFailureKind } from "./key-pool";
import type { KeyCredentials, LlmKeyStore } from "./key-store";
import type { AiBudgetStore, AiRunStore, VerifierResult } from "./ledger";
import type {
  FetchLike,
  LlmGateway,
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmInput,
  LlmLogger,
  LlmOutputSchema,
  LlmProvider,
  LlmProviderAdapter,
  LlmPurpose,
} from "./types";

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Ước lượng token đầu vào: khoảng 4 ký tự mỗi token. Chỉ dùng để chặn TPM sớm, không dùng để tính chi phí.
const CHARS_PER_TOKEN = 4;
// A 480p H.264 clip costs about one input token per 280 bytes; its base64 must not be counted as text.
const VIDEO_BYTES_PER_TOKEN = 280;

// Input tokens used to pick a key. Images keep the old text count (their base64 is part of the JSON); videos are
// priced by file size instead, since base64 characters would overstate them by a wide margin.
export function estimateInputTokens(input: LlmInput): number {
  const { videos, ...rest } = input;
  const text = Math.ceil(JSON.stringify(rest).length / CHARS_PER_TOKEN);
  const media = (videos ?? []).reduce(
    (sum, video) => sum + Math.ceil((video.dataBase64.length * 3) / 4 / VIDEO_BYTES_PER_TOKEN),
    0,
  );
  return text + media;
}

// Ngày ngân sách theo giờ UTC+7 (spec §3: mọi mốc thời gian là Asia/Ho_Chi_Minh).
export function budgetDayStart(now: Date): Date {
  return new Date(Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) * DAY_MS - VN_OFFSET_MS);
}

export interface LlmGatewayDeps {
  readonly config: LlmGatewayConfig;
  readonly adapters: readonly LlmProviderAdapter[];
  readonly runs: AiRunStore;
  readonly budgets: AiBudgetStore;
  readonly logger?: LlmLogger;
  readonly now?: () => Date;
  // Kho key trong DB. Khi provider có khoá trong kho, lượt gọi đi theo kho; không có thì dùng adapter cố định.
  readonly keys?: LlmKeyStore;
  // Dựng adapter cho một khoá đã giải mã. Bắt buộc khi có `keys`.
  readonly adapterForKey?: (credentials: KeyCredentials) => LlmProviderAdapter;
  // Provider có khoá trong kho, để không báo "thiếu adapter" cho provider chỉ có khoá trong kho.
  readonly pooledProviders?: readonly LlmProvider[];
}

function stripSchemaMeta(schema: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "$schema" && key !== "$id"));
}

function parseOutput<T>(text: string, schema: LlmOutputSchema<T>): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LlmProviderError("OUTPUT_NOT_JSON");
  }
  try {
    return schema.parse(json);
  } catch {
    throw new LlmProviderError("OUTPUT_SCHEMA_MISMATCH");
  }
}

// Phân loại lỗi của provider thành loại lỗi tác động lên khoá (ADR 0016, spec 5.3).
export function keyFailureKindOf(reason: ProviderFailureReason): KeyFailureKind {
  switch (reason) {
    case "RATE_LIMITED":
      return "quota_minute";
    case "AUTH_REJECTED":
      return "invalid_key";
    case "NETWORK":
    case "TIMEOUT":
    case "HTTP_5XX":
      return "transient";
    case "HTTP_4XX":
      return "model_unavailable";
    default:
      return "other";
  }
}

// Kết quả một lần gọi provider. Luôn có runId, tokens và latency để ghi nhật ký khoá.
type AttemptOutcome<T> =
  | {
      readonly kind: "ok";
      readonly result: LlmGenerateResult<T>;
      readonly runId: string;
      readonly tokens: number;
      readonly latencyMs: number;
    }
  | {
      readonly kind: "failed";
      readonly failure: LlmAttemptFailure;
      readonly outcome: "quota_minute" | "invalid_key" | "transient" | "error";
      readonly runId: string;
      readonly tokens: number;
      readonly latencyMs: number;
    };

function attemptOutcomeOf(kind: KeyFailureKind): "quota_minute" | "invalid_key" | "transient" | "error" {
  if (kind === "quota_minute" || kind === "invalid_key" || kind === "transient") return kind;
  return "error";
}

export class DefaultLlmGateway implements LlmGateway {
  private readonly config: LlmGatewayConfig;
  private readonly adapters = new Map<LlmProvider, LlmProviderAdapter>();
  private readonly runs: AiRunStore;
  private readonly budgets: AiBudgetStore;
  private readonly logger: LlmLogger;
  private readonly now: () => Date;
  private readonly keys: LlmKeyStore | undefined;
  private readonly adapterForKey: ((credentials: KeyCredentials) => LlmProviderAdapter) | undefined;
  private readonly pooled: ReadonlySet<LlmProvider>;

  constructor(deps: LlmGatewayDeps) {
    this.config = validateConfig(deps.config);
    for (const adapter of deps.adapters) this.adapters.set(adapter.provider, adapter);
    this.runs = deps.runs;
    this.budgets = deps.budgets;
    this.logger = deps.logger ?? silentLogger;
    this.now = deps.now ?? (() => new Date());
    this.keys = deps.keys;
    this.adapterForKey = deps.adapterForKey;
    this.pooled = new Set(deps.pooledProviders ?? []);
    if (this.keys !== undefined && this.adapterForKey === undefined) {
      throw new LlmConfigError("Kho key AI cần adapterForKey.");
    }
    for (const purpose of Object.values(this.config.purposes)) {
      for (const ref of this.targetsOf(purpose)) {
        if (!this.adapters.has(ref.provider) && !this.pooled.has(ref.provider)) {
          throw new LlmConfigError(`Thiếu adapter cho provider ${ref.provider}.`);
        }
      }
    }
  }

  async generate<T>(request: LlmGenerateRequest<T>): Promise<LlmGenerateResult<T>> {
    const purposeConfig = this.config.purposes[request.purpose];
    const failures: LlmAttemptFailure[] = [];
    const counter = { value: 0 };
    for (const target of this.targetsOf(purposeConfig)) {
      const pooledKeys = this.keys === undefined ? [] : await this.keys.loadKeys([target.provider], this.now());
      if (pooledKeys.length > 0) {
        const result = await this.generateWithPool(request, purposeConfig, target, failures, counter);
        if (result !== null) return result;
        continue;
      }
      const adapter = this.adapters.get(target.provider);
      // Provider không còn khoá nào trong kho và không có adapter cố định: bỏ qua target này.
      if (adapter === undefined) continue;
      counter.value += 1;
      await this.assertBudget(request.purpose);
      const outcome = await this.attempt(request, purposeConfig, target, counter.value, adapter, null);
      if (outcome.kind === "ok") return outcome.result;
      failures.push(outcome.failure);
    }
    throw new LlmUnavailableError(request.purpose, failures);
  }

  async recordVerifierResult(runId: string, result: VerifierResult): Promise<void> {
    await this.runs.markVerifierResult(runId, result);
  }

  private targetsOf(purpose: LlmPurposeConfig): readonly LlmModelRef[] {
    return purpose.fallback === undefined ? [purpose] : [purpose, purpose.fallback];
  }

  private async assertBudget(purpose: LlmPurpose): Promise<void> {
    const limitText = await this.budgets.dailyLimitUsd(purpose);
    const limit = limitText === null ? null : parseMicroUsd(limitText);
    // Chưa cấu hình ngân sách = chưa được phép tiêu tiền.
    if (limit === null) throw new LlmBudgetExceededError(purpose);
    const spentText = await this.runs.spentUsdSince(purpose, budgetDayStart(this.now()));
    const spent = parseMicroUsd(spentText);
    if (spent === null || spent >= limit) throw new LlmBudgetExceededError(purpose);
  }

  // Thử các khoá của một provider theo spec 5.1 và 5.3. Trả null khi hết khoá dùng được hoặc gặp lỗi không do khoá,
  // để caller chuyển sang target tiếp theo (fallback).
  private async generateWithPool<T>(
    request: LlmGenerateRequest<T>,
    purposeConfig: LlmPurposeConfig,
    target: LlmModelRef,
    failures: LlmAttemptFailure[],
    counter: { value: number },
  ): Promise<LlmGenerateResult<T> | null> {
    const keys = this.keys;
    const adapterForKey = this.adapterForKey;
    if (keys === undefined || adapterForKey === undefined) return null;
    const estTokens = estimateInputTokens(request.input) + purposeConfig.maxTokens;
    const exclude = new Set<string>();
    const retried = new Set<string>();
    let retryKeyId: string | null = null;
    for (;;) {
      const now = this.now();
      const records = await keys.loadKeys([target.provider], now);
      let keyId: string | null = retryKeyId;
      keyId ??= pickPoolKey(records, target.provider, now, exclude, estTokens)?.id ?? null;
      retryKeyId = null;
      if (keyId === null) return null;
      exclude.add(keyId);

      let credentials: KeyCredentials;
      try {
        credentials = await keys.credentialsOf(keyId);
      } catch (error) {
        if (!(error instanceof LlmKeySecretError)) throw error;
        await keys.applyFailure(keyId, { status: "error", cooldownUntil: null, errorCode: "decrypt_failed" });
        this.logger.warn(`llm key ${keyId} cannot be decrypted; switching key`);
        continue;
      }

      counter.value += 1;
      await this.assertBudget(request.purpose);
      const attemptId = await keys.beginAttempt({
        keyId,
        provider: target.provider,
        model: target.model,
        purpose: request.purpose,
        attemptNo: counter.value,
        estTokens,
        createdAt: now,
      });
      const adapter = adapterForKey(credentials);
      const outcome = await this.attempt(request, purposeConfig, target, counter.value, adapter, keyId);
      await keys.finishAttempt(attemptId, {
        outcome: outcome.kind === "ok" ? "ok" : outcome.outcome,
        tokens: outcome.tokens,
        latencyMs: outcome.latencyMs,
        runId: outcome.runId,
      });

      if (outcome.kind === "ok") {
        await keys.markOk(keyId);
        return outcome.result;
      }
      failures.push(outcome.failure);
      const kind = keyFailureKindOf(outcome.failure.reason);
      const decision = decideAfterFailure(kind, {
        now: this.now(),
        nextDayReset: nextMidnightInZone(now, QUOTA_DAY_ZONE[target.provider]),
      });
      if (decision.status !== null || decision.errorCode !== null) {
        await keys.applyFailure(keyId, {
          status: decision.status,
          cooldownUntil: decision.cooldownUntil,
          errorCode: decision.errorCode,
        });
      }
      if (decision.retrySameKeyOnce && !retried.has(keyId)) {
        retried.add(keyId);
        retryKeyId = keyId;
        exclude.delete(keyId);
        continue;
      }
      if (!decision.switchKey) return null;
    }
  }

  private async attempt<T>(
    request: LlmGenerateRequest<T>,
    purposeConfig: LlmPurposeConfig,
    target: LlmModelRef,
    attempt: number,
    adapter: LlmProviderAdapter,
    keyId: string | null,
  ): Promise<AttemptOutcome<T>> {
    const price = this.config.pricing[pricingKey(target)];
    if (price === undefined) throw new LlmConfigError(`Thiếu cấu hình cho ${pricingKey(target)}.`);
    const startedAt = performance.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let output: T | undefined;
    let failure: LlmProviderError | undefined;
    try {
      const called = await adapter.call({
        model: target.model,
        ...(purposeConfig.temperature === undefined ? {} : { temperature: purposeConfig.temperature }),
        ...(purposeConfig.effort === undefined ? {} : { effort: purposeConfig.effort }),
        maxTokens: purposeConfig.maxTokens,
        input: request.input,
        schemaName: request.schema.name,
        jsonSchema: stripSchemaMeta(request.schema.jsonSchema),
      });
      inputTokens = called.inputTokens;
      outputTokens = called.outputTokens;
      output = parseOutput(called.text, request.schema);
    } catch (error) {
      if (!(error instanceof LlmProviderError)) throw error;
      failure = error;
      inputTokens = inputTokens === 0 ? error.inputTokens : inputTokens;
      outputTokens = outputTokens === 0 ? error.outputTokens : outputTokens;
    }
    const latencyMs = Math.round(performance.now() - startedAt);
    const costMicro =
      tokenCostMicroUsd(inputTokens, parseMicroUsd(price.inputUsdPerMillionTokens) ?? 0n) +
      tokenCostMicroUsd(outputTokens, parseMicroUsd(price.outputUsdPerMillionTokens) ?? 0n);
    const runId = await this.runs.record({
      purpose: request.purpose,
      provider: target.provider,
      model: target.model,
      promptVersion: purposeConfig.promptVersion,
      evidencePackHash: request.evidencePackHash ?? null,
      inputTokens,
      outputTokens,
      costUsd: formatMicroUsd(costMicro),
      latencyMs,
      attempts: attempt,
    });
    const keyNote = keyId === null ? "" : ` key=${keyId}`;
    const label = `llm purpose=${request.purpose} ${pricingKey(target)} attempt=${String(attempt)}${keyNote}`;
    const tokens = inputTokens + outputTokens;
    if (failure !== undefined || output === undefined) {
      const reason: ProviderFailureReason = failure?.reason ?? "RESPONSE_INVALID";
      const status = failure?.httpStatus;
      const failureRecord: LlmAttemptFailure = {
        provider: target.provider,
        model: target.model,
        reason,
        ...(status === undefined ? {} : { httpStatus: status }),
      };
      this.logger.warn(`${label} failed reason=${reason} latencyMs=${String(latencyMs)}`);
      return {
        kind: "failed",
        failure: failureRecord,
        outcome: attemptOutcomeOf(keyFailureKindOf(reason)),
        runId,
        tokens,
        latencyMs,
      };
    }
    this.logger.info(`${label} ok latencyMs=${String(latencyMs)} costUsd=${formatMicroUsd(costMicro)}`);
    return {
      kind: "ok",
      runId,
      tokens,
      latencyMs,
      result: {
        output,
        usage: {
          runId,
          provider: target.provider,
          model: target.model,
          promptVersion: purposeConfig.promptVersion,
          inputTokens,
          outputTokens,
          costUsd: formatMicroUsd(costMicro),
          latencyMs,
          attempts: attempt,
        },
      },
    };
  }
}

// Claude through the API or an Anthropic-compatible gateway: base URL, Bearer token and extra headers.
export interface AnthropicConnection {
  readonly baseUrl: string;
  readonly authToken: string;
  readonly customHeaders: Readonly<Record<string, string>>;
}

export interface CreateLlmGatewayOptions {
  readonly config: LlmGatewayConfig;
  readonly apiKeys: Partial<Record<Exclude<LlmProvider, "anthropic" | "gemini_gateway">, string>>;
  readonly anthropic?: AnthropicConnection;
  readonly runs: AiRunStore;
  readonly budgets: AiBudgetStore;
  readonly logger?: LlmLogger;
  readonly fetch?: FetchLike;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
  // Kho key trong DB (ADR 0016). Bỏ trống thì chỉ dùng khoá cố định từ env/settings cũ.
  readonly keys?: LlmKeyStore;
  readonly pooledProviders?: readonly LlmProvider[];
}

export function createLlmGateway(options: CreateLlmGatewayOptions): DefaultLlmGateway {
  const adapters: LlmProviderAdapter[] = [];
  const common = {
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  };
  const { gemini, openai } = options.apiKeys;
  if (gemini !== undefined) adapters.push(new GeminiAdapter({ apiKey: gemini, ...common }));
  if (openai !== undefined) adapters.push(new OpenAiAdapter({ apiKey: openai, ...common }));
  const { anthropic } = options;
  if (anthropic !== undefined) {
    adapters.push(
      new AnthropicAdapter({
        authToken: anthropic.authToken,
        baseUrl: anthropic.baseUrl,
        customHeaders: anthropic.customHeaders,
        ...common,
      }),
    );
  }
  const adapterForKey = (credentials: KeyCredentials): LlmProviderAdapter => {
    if (credentials.provider === "anthropic") {
      const { connection } = credentials;
      return new AnthropicAdapter({
        authToken: connection.authToken,
        baseUrl: connection.baseUrl,
        customHeaders: connection.customHeaders,
        ...common,
      });
    }
    if (credentials.provider === "gemini_gateway") {
      return new GeminiAdapter({ apiKey: credentials.apiKey, baseUrl: credentials.baseUrl, ...common });
    }
    return credentials.provider === "gemini"
      ? new GeminiAdapter({ apiKey: credentials.apiKey, ...common })
      : new OpenAiAdapter({ apiKey: credentials.apiKey, ...common });
  };
  // Header values (a user id behind X-Lutech-User, say) are scrubbed from logs like the keys.
  const secrets = [
    ...Object.values(options.apiKeys),
    ...(anthropic === undefined ? [] : [anthropic.authToken, ...Object.values(anthropic.customHeaders)]),
  ];
  return new DefaultLlmGateway({
    config: options.config,
    adapters,
    runs: options.runs,
    budgets: options.budgets,
    logger: redactingLogger(options.logger ?? silentLogger, secrets),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.keys === undefined ? {} : { keys: options.keys, adapterForKey }),
    ...(options.pooledProviders === undefined ? {} : { pooledProviders: options.pooledProviders }),
  });
}
