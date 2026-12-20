import {
  anthropicHeaders,
  GEMINI_BASE_URL,
  LlmConfigError,
  OPENAI_BASE_URL,
  parseCustomHeaders,
} from "@adintel/llm-gateway";

import { authErrors } from "../../../iam/auth/auth.errors";
import { CredentialRejectedError, PlatformUnavailableError } from "../../connections.errors";

import type { CredentialDraft, Provider } from "../../connections.schemas";
import type { PlatformConnector, ValidatedConnection } from "../platform-connector";
import type { FetchLike } from "@adintel/platform-clients";

const TIMEOUT_MS = 20_000;
const REJECTED_STATUSES = new Set([401, 403]);
const NOT_LISTED_STATUSES = new Set([404, 405]);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// The cheapest Claude model answers the 1-token probe when the gateway does not list models.
export const PROBE_MODEL = "claude-haiku-5-5";

type LlmProvider = Extract<Provider, "anthropic" | "gemini" | "gemini_gateway" | "openai">;

// Every outcome is a status code: the response body and the network error text can echo the token, so neither is read.
async function statusOf(
  provider: LlmProvider,
  fetchImpl: FetchLike,
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
): Promise<number> {
  try {
    const response = await fetchImpl(url, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    return response.status;
  } catch {
    throw new PlatformUnavailableError(provider);
  }
}

function judge(provider: LlmProvider, status: number): void {
  if (REJECTED_STATUSES.has(status)) throw new CredentialRejectedError(provider, `HTTP_${String(status)}`);
  if (status < 200 || status >= 300) throw new PlatformUnavailableError(provider);
}

// The token travels as a Bearer header, so plain http is only accepted for a gateway on this machine.
export function normalizeGatewayUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw authErrors.validation("secret.base_url");
  }
  const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.username !== "" || url.password !== "" || url.search !== "") {
    throw authErrors.validation("secret.base_url");
  }
  return url.toString().replace(/\/+$/, "");
}

function customHeadersOf(text: string | undefined): Readonly<Record<string, string>> {
  try {
    return parseCustomHeaders(text);
  } catch (error) {
    if (error instanceof LlmConfigError) throw authErrors.validation("secret.custom_headers");
    throw error;
  }
}

// Claude through the admin's Anthropic-compatible gateway (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN and
// ANTHROPIC_CUSTOM_HEADERS). GET /v1/models proves address and token; a gateway that does not list models (404/405)
// gets a 1-token Messages call with the cheapest model instead.
export class AnthropicConnector implements PlatformConnector {
  constructor(private readonly fetchImpl: FetchLike) {}

  async validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const baseUrl = normalizeGatewayUrl(draft.secret.base_url ?? "");
    const authToken = (draft.secret.auth_token ?? "").trim();
    const customText = (draft.secret.custom_headers ?? "").trim();
    const headers = anthropicHeaders(authToken, customHeadersOf(customText));
    let status = await statusOf("anthropic", this.fetchImpl, `${baseUrl}/v1/models?limit=1`, {
      method: "GET",
      headers,
    });
    if (NOT_LISTED_STATUSES.has(status)) {
      status = await statusOf("anthropic", this.fetchImpl, `${baseUrl}/v1/messages`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ model: PROBE_MODEL, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      });
    }
    judge("anthropic", status);
    return {
      storedSecret: {
        base_url: baseUrl,
        auth_token: authToken,
        ...(customText === "" ? {} : { custom_headers: customText }),
      },
      meta: { base_url: baseUrl },
      accounts: [],
    };
  }
}

// Gemini and OpenAI: listing one model proves the key. Gemini answers an unknown key with 400 API_KEY_INVALID.
export class ApiKeyLlmConnector implements PlatformConnector {
  constructor(
    private readonly provider: "gemini" | "gemini_gateway" | "openai",
    private readonly fetchImpl: FetchLike,
  ) {}

  async validate(draft: CredentialDraft): Promise<ValidatedConnection> {
    const apiKey = (draft.secret.api_key ?? "").trim();
    const isGemini = this.provider === "gemini" || this.provider === "gemini_gateway";
    // The gateway base URL is part of the stored secret, so it is checked together with the key.
    const geminiBase =
      this.provider === "gemini_gateway" ? (draft.secret.base_url ?? "").trim().replace(/\/+$/, "") : GEMINI_BASE_URL;
    const request = isGemini
      ? { url: `${geminiBase}/models?pageSize=1`, headers: { "x-goog-api-key": apiKey } }
      : { url: `${OPENAI_BASE_URL}/models`, headers: { Authorization: `Bearer ${apiKey}` } };
    const status = await statusOf(this.provider, this.fetchImpl, request.url, {
      method: "GET",
      headers: request.headers,
    });
    if (isGemini && status === 400) throw new CredentialRejectedError(this.provider, "HTTP_400");
    judge(this.provider, status);
    const storedSecret =
      this.provider === "gemini_gateway" ? { base_url: geminiBase, api_key: apiKey } : { api_key: apiKey };
    return { storedSecret, meta: {}, accounts: [] };
  }
}
