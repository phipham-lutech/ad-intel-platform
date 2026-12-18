import { AnthropicAdapter } from "./adapters/anthropic";
import { GeminiAdapter } from "./adapters/gemini";
import { OpenAiAdapter } from "./adapters/openai";
import { validateConfig, pricingKey } from "./config";
import { formatMicroUsd, parseMicroUsd, tokenCostMicroUsd } from "./decimal";
import { LlmBudgetExceededError, LlmConfigError, LlmProviderError, LlmUnavailableError } from "./errors";
import { redactingLogger } from "./redact";
import { silentLogger } from "./types";

import type { LlmGatewayConfig, LlmModelRef, LlmPurposeConfig } from "./config";
import type { LlmAttemptFailure, ProviderFailureReason } from "./errors";
import type { AiBudgetStore, AiRunStore, VerifierResult } from "./ledger";
import type {
  FetchLike,
  LlmGateway,
  LlmGenerateRequest,
  LlmGenerateResult,
  LlmLogger,
  LlmOutputSchema,
  LlmProvider,
  LlmProviderAdapter,
  LlmPurpose,
} from "./types";

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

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

export class DefaultLlmGateway implements LlmGateway {
  private readonly config: LlmGatewayConfig;
  private readonly adapters = new Map<LlmProvider, LlmProviderAdapter>();
  private readonly runs: AiRunStore;
  private readonly budgets: AiBudgetStore;
  private readonly logger: LlmLogger;
  private readonly now: () => Date;

  constructor(deps: LlmGatewayDeps) {
    this.config = validateConfig(deps.config);
    for (const adapter of deps.adapters) this.adapters.set(adapter.provider, adapter);
    this.runs = deps.runs;
    this.budgets = deps.budgets;
    this.logger = deps.logger ?? silentLogger;
    this.now = deps.now ?? (() => new Date());
    for (const purpose of Object.values(this.config.purposes)) {
      for (const ref of this.targetsOf(purpose)) {
        if (!this.adapters.has(ref.provider)) throw new LlmConfigError(`Thiếu adapter cho provider ${ref.provider}.`);
      }
    }
  }

  async generate<T>(request: LlmGenerateRequest<T>): Promise<LlmGenerateResult<T>> {
    const purposeConfig = this.config.purposes[request.purpose];
    const failures: LlmAttemptFailure[] = [];
    const targets = this.targetsOf(purposeConfig);
    for (const [index, target] of targets.entries()) {
      const attempt = index + 1;
      await this.assertBudget(request.purpose);
      const result = await this.attempt(request, purposeConfig, target, attempt, failures);
      if (result !== null) return result;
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

  private async attempt<T>(
    request: LlmGenerateRequest<T>,
    purposeConfig: LlmPurposeConfig,
    target: LlmModelRef,
    attempt: number,
    failures: LlmAttemptFailure[],
  ): Promise<LlmGenerateResult<T> | null> {
    const adapter = this.adapters.get(target.provider);
    const price = this.config.pricing[pricingKey(target)];
    if (adapter === undefined || price === undefined)
      throw new LlmConfigError(`Thiếu cấu hình cho ${pricingKey(target)}.`);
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
    const label = `llm purpose=${request.purpose} ${pricingKey(target)} attempt=${String(attempt)}`;
    if (failure !== undefined || output === undefined) {
      const reason: ProviderFailureReason = failure?.reason ?? "RESPONSE_INVALID";
      const status = failure?.httpStatus;
      failures.push({
        provider: target.provider,
        model: target.model,
        reason,
        ...(status === undefined ? {} : { httpStatus: status }),
      });
      this.logger.warn(`${label} failed reason=${reason} latencyMs=${String(latencyMs)}`);
      return null;
    }
    this.logger.info(`${label} ok latencyMs=${String(latencyMs)} costUsd=${formatMicroUsd(costMicro)}`);
    return {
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
  readonly apiKeys: Partial<Record<Exclude<LlmProvider, "anthropic">, string>>;
  readonly anthropic?: AnthropicConnection;
  readonly runs: AiRunStore;
  readonly budgets: AiBudgetStore;
  readonly logger?: LlmLogger;
  readonly fetch?: FetchLike;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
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
  });
}
