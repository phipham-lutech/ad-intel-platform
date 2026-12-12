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
export const PROVIDER_SPECS: readonly ProviderSpec[] = [
  {
    provider: "meta",
    kind: "system_user_token",
    fields: [
      { key: "access_token", mono: true },
      { key: "app_secret", mono: true },
    ],
  },
  {
    // UNVERIFIED(SPK-001): Google may also need a developer token field in the credential
    provider: "google",
    kind: "service_account",
    fields: [
      { key: "service_account_json", multiline: true, mono: true },
      { key: "login_customer_id", optional: true, plain: true },
    ],
  },
  {
    provider: "tiktok",
    kind: "oauth_auth_code",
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
];

export const specFor = (provider: CredentialProvider): ProviderSpec => {
  const found = PROVIDER_SPECS.find((spec) => spec.provider === provider);
  return found ?? (PROVIDER_SPECS[0] as ProviderSpec);
};

export type SecretErrorCode = "required" | "invalidJson" | "invalidCustomerId" | "invalidUrl";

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

const checkField = (spec: SecretFieldSpec, value: string): SecretErrorCode | null => {
  if (value === "") return spec.optional ? null : "required";
  if (spec.key === "service_account_json" && !isJsonObject(value)) return "invalidJson";
  if (spec.key === "login_customer_id" && !/^\d{10}$/.test(value.replaceAll("-", ""))) return "invalidCustomerId";
  if (spec.key === "base_url" && !isHttpUrl(value)) return "invalidUrl";
  return null;
};

export type SecretErrors = Partial<Record<string, SecretErrorCode>>;

export const validateSecret = (spec: ProviderSpec, values: Readonly<Record<string, string>>): SecretErrors => {
  const errors: SecretErrors = {};
  for (const field of spec.fields) {
    const code = checkField(field, (values[field.key] ?? "").trim());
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
