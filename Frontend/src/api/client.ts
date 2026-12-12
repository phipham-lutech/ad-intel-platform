import createClient from "openapi-fetch";

import type { components, paths } from "./schema";
import type { Client, Middleware } from "openapi-fetch";

export type Schemas = components["schemas"];
export type ErrorResponse = Schemas["ErrorResponse"];
export type ApiClient = Client<paths>;

export const API_BASE_PATH = "/api/v1";
export const CSRF_HEADER = "X-CSRF-Token";
export const CSRF_COOKIE = "adintel_csrf";
export const UNKNOWN_ERROR_CODE = "UNKNOWN_ERROR";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SESSION_PATHS = new Set(["/auth/login", "/auth/me"]);

export class ApiError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;
  readonly status: number;

  constructor(code: string, params: Record<string, unknown>, status: number) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.params = params;
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toApiError(body: unknown, status: number): ApiError {
  if (isRecord(body) && typeof body.code === "string" && /^[A-Z][A-Z0-9_]*$/.test(body.code)) {
    return new ApiError(body.code, isRecord(body.params) ? body.params : {}, status);
  }
  return new ApiError(UNKNOWN_ERROR_CODE, {}, status);
}

export function readCsrfCookie(): string | undefined {
  if (typeof document === "undefined") return undefined;
  for (const part of document.cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === CSRF_COOKIE && value.length > 0) return decodeURIComponent(value.join("="));
  }
  return undefined;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: (input: Request) => Promise<Response>;
}

function csrfMiddleware(): Middleware {
  let sessionToken: string | undefined;
  return {
    onRequest({ request }) {
      if (SAFE_METHODS.has(request.method)) return undefined;
      const token = sessionToken ?? readCsrfCookie();
      if (token !== undefined) request.headers.set(CSRF_HEADER, token);
      return request;
    },
    async onResponse({ schemaPath, response }) {
      if (!SESSION_PATHS.has(schemaPath) || !response.ok) return undefined;
      const body: unknown = await response.clone().json();
      if (isRecord(body) && typeof body.csrf_token === "string") sessionToken = body.csrf_token;
      return undefined;
    },
  };
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl ?? API_BASE_PATH,
    credentials: "include",
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  client.use(csrfMiddleware());
  return client;
}
