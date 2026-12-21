export const LLM_PURPOSES = ["EVALUATION_EXPLAIN", "INSIGHT_DRAFT", "CREATIVE_ATTRIBUTES"] as const;
export type LlmPurpose = (typeof LLM_PURPOSES)[number];

export const LLM_PROVIDERS = ["gemini", "gemini_gateway", "openai", "anthropic"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

// Anthropic output_config.effort. Gemini and OpenAI take a temperature instead (ADR 0015).
export const LLM_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type LlmEffort = (typeof LLM_EFFORTS)[number];

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface LlmLogger {
  info(message: string): void;
  warn(message: string): void;
}

export const silentLogger: LlmLogger = {
  info: () => undefined,
  warn: () => undefined,
};

export interface LlmImage {
  readonly mimeType: string;
  readonly dataBase64: string;
}

export interface LlmVideo {
  readonly mimeType: string;
  readonly dataBase64: string;
}

export interface LlmInput {
  readonly system?: string;
  readonly user: string;
  readonly images?: readonly LlmImage[];
  readonly videos?: readonly LlmVideo[];
}

export interface LlmOutputSchema<T> {
  readonly name: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
  parse(value: unknown): T;
}

export interface LlmGenerateRequest<T> {
  readonly purpose: LlmPurpose;
  readonly input: LlmInput;
  readonly schema: LlmOutputSchema<T>;
  readonly evidencePackHash?: string;
}

export interface LlmUsage {
  readonly runId: string;
  readonly provider: LlmProvider;
  readonly model: string;
  readonly promptVersion: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: string;
  readonly latencyMs: number;
  readonly attempts: number;
}

export interface LlmGenerateResult<T> {
  readonly output: T;
  readonly usage: LlmUsage;
}

export interface LlmGateway {
  generate<T>(request: LlmGenerateRequest<T>): Promise<LlmGenerateResult<T>>;
}

export interface ProviderCallParams {
  readonly model: string;
  // Sent by the providers that take it; Anthropic never receives a temperature.
  readonly temperature?: number;
  // Sent to Anthropic only; null or absent leaves the model default.
  readonly effort?: LlmEffort;
  readonly maxTokens: number;
  readonly input: LlmInput;
  readonly schemaName: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
}

export interface ProviderCallResult {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface LlmProviderAdapter {
  readonly provider: LlmProvider;
  call(params: ProviderCallParams): Promise<ProviderCallResult>;
}
