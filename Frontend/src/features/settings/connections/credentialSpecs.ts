import { ApiError } from "../../../api/client";

import type { Schemas } from "../../../api/client";

export type CredentialProvider = Schemas["CredentialProvider"];

export interface SecretFieldSpec {
  key: string;
  multiline?: boolean;
  optional?: boolean;
  plain?: boolean;
  mono?: boolean;
}

export interface ProviderSpec {
  provider: CredentialProvider;
  kind: string;
  fields: readonly SecretFieldSpec[];
}

// UNVERIFIED(SPK-003): Meta and TikTok secret field names follow official docs, not a real response
// Kinds and keys must match SECRET_SHAPES in the API (connections.schemas.ts): it refuses any other shape.
export const PROVIDER_SPECS: readonly ProviderSpec[] = [
  {
    provider: "meta",
    kind: "system_user_token",
    fields: [
      { key: "access_token", mono: true },
      { key: "app_id", plain: true },
      { key: "app_secret", mono: true },
    ],
  },
  {
    // UNVERIFIED(SPK-001): Google may also need a developer token field in the credential
    provider: "google",
    kind: "service_account",
    fields: [
      { key: "service_account_json", multiline: true, mono: true },
      { key: "login_customer_id", plain: true },
    ],
  },
  {
    provider: "tiktok",
    kind: "auth_code",
    fields: [
      { key: "app_id", plain: true },
      { key: "app_secret", mono: true },
      { key: "auth_code", mono: true },
    ],
  },
  // UNVERIFIED(SPK-002): Adjust API token credential shape
  { provider: "adjust", kind: "api_token", fields: [{ key: "api_token", mono: true }] },
  {
    provider: "ads_management",
    kind: "api_key",
    fields: [
      { key: "base_url", plain: true },
      { key: "api_key", mono: true },
    ],
  },
  // Same three values as ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN and ANTHROPIC_CUSTOM_HEADERS of the gateway.
  {
    provider: "anthropic",
    kind: "gateway",
    fields: [
      { key: "base_url", plain: true },
      { key: "auth_token", mono: true },
      { key: "custom_headers", multiline: true, mono: true, optional: true },
    ],
  },
  { provider: "gemini", kind: "api_key", fields: [{ key: "api_key", mono: true }] },
  // Gateway URL and key are stored together, like the Claude gateway.
  {
    provider: "gemini_gateway",
    kind: "api_key",
    fields: [
      { key: "base_url", plain: true },
      { key: "api_key", mono: true },
    ],
  },
  { provider: "openai", kind: "api_key", fields: [{ key: "api_key", mono: true }] },
];

// A provider can take its secret in more than one way; the first spec above is the default, these are the others.
export const ALTERNATIVE_SPECS: readonly ProviderSpec[] = [
  {
    // A long-lived token already in hand skips the single-use auth_code exchange
    provider: "tiktok",
    kind: "access_token",
    fields: [
      { key: "app_id", plain: true },
      { key: "app_secret", mono: true },
      { key: "access_token", mono: true },
    ],
  },
];

export const kindsFor = (provider: CredentialProvider): string[] => [
  ...PROVIDER_SPECS.filter((spec) => spec.provider === provider).map((spec) => spec.kind),
  ...ALTERNATIVE_SPECS.filter((spec) => spec.provider === provider).map((spec) => spec.kind),
];

export const specFor = (provider: CredentialProvider, kind?: string): ProviderSpec => {
  const wanted =
    kind === undefined ? undefined : ALTERNATIVE_SPECS.find((s) => s.provider === provider && s.kind === kind);
  const found = wanted ?? PROVIDER_SPECS.find((spec) => spec.provider === provider);
  return found ?? (PROVIDER_SPECS[0] as ProviderSpec);
};

export type SecretErrorCode =
  "required" | "invalidJson" | "invalidCustomerId" | "invalidUrl" | "invalidGatewayUrl" | "invalidHeaders";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const HEADER_LINE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+:\s*\S/;
const RESERVED_HEADERS = new Set(["authorization", "x-api-key", "anthropic-version", "content-type", "host"]);

// The token travels as a Bearer header: the API takes plain http only for a gateway on the same machine.
const isGatewayUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
    return (url.protocol === "https:" || local) && url.search === "" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
};

// One "Name: Value" per line, like ANTHROPIC_CUSTOM_HEADERS; the adapter sets Authorization and the version itself.
const areHeaderLines = (value: string): boolean =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .every((line) => HEADER_LINE.test(line) && !RESERVED_HEADERS.has(line.split(":")[0]?.trim().toLowerCase() ?? ""));

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

const isJsonObject = (value: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
};

const checkField = (spec: SecretFieldSpec, value: string, provider: CredentialProvider): SecretErrorCode | null => {
  if (value === "") return spec.optional ? null : "required";
  if (provider === "anthropic" && spec.key === "base_url") return isGatewayUrl(value) ? null : "invalidGatewayUrl";
  if (spec.key === "custom_headers" && !areHeaderLines(value)) return "invalidHeaders";
  if (spec.key === "service_account_json" && !isJsonObject(value)) return "invalidJson";
  if (spec.key === "login_customer_id" && !/^\d{10}$/.test(value.replaceAll("-", ""))) return "invalidCustomerId";
  if (spec.key === "base_url" && !isHttpUrl(value)) return "invalidUrl";
  return null;
};

export type SecretErrors = Partial<Record<string, SecretErrorCode>>;

export const validateSecret = (spec: ProviderSpec, values: Readonly<Record<string, string>>): SecretErrors => {
  const errors: SecretErrors = {};
  for (const field of spec.fields) {
    const code = checkField(field, (values[field.key] ?? "").trim(), spec.provider);
    if (code !== null) errors[field.key] = code;
  }
  return errors;
};

export const buildSecret = (spec: ProviderSpec, values: Readonly<Record<string, string>>): Record<string, string> => {
  const secret: Record<string, string> = {};
  for (const field of spec.fields) {
    const raw = (values[field.key] ?? "").trim();
    if (raw === "") continue;
    secret[field.key] = field.key === "login_customer_id" ? raw.replaceAll("-", "") : raw;
  }
  return secret;
};

const SECRET_FIELD_PREFIX = "secret.";

// The API names the rejected input in VALIDATION_FAILED params.field: "label" or "secret.<key>".
export const serverFieldError = (error: unknown): string | null => {
  if (!(error instanceof ApiError) || error.code !== "VALIDATION_FAILED") return null;
  const field = error.params["field"];
  if (typeof field !== "string") return null;
  if (field === "label") return field;
  return field.startsWith(SECRET_FIELD_PREFIX) ? field.slice(SECRET_FIELD_PREFIX.length) : null;
};
