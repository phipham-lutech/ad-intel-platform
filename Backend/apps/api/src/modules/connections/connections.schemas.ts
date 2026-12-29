import { z } from "zod";

import { authErrors } from "../iam/auth/auth.errors";
import { parseBody } from "../iam/auth/auth.schemas";

export const PROVIDERS = [
  "meta",
  "google",
  "tiktok",
  "adjust",
  "ads_management",
  "anthropic",
  "gemini",
  "gemini_gateway",
  "openai",
] as const;
export type Provider = (typeof PROVIDERS)[number];

interface SecretShape {
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

// Secret fields per provider and kind. Anything outside required + optional is refused so a typo never gets stored.
export const SECRET_SHAPES: Readonly<Record<Provider, Readonly<Record<string, SecretShape>>>> = {
  meta: { system_user_token: { required: ["access_token", "app_id", "app_secret"], optional: [] } },
  google: {
    service_account: {
      required: ["service_account_json", "login_customer_id"],
      optional: ["developer_token"],
    },
  },
  // An auth_code is spent on its first exchange; a long-lived access_token already in hand skips the exchange.
  tiktok: {
    auth_code: { required: ["app_id", "app_secret", "auth_code"], optional: [] },
    access_token: { required: ["app_id", "app_secret", "access_token"], optional: [] },
  },
  adjust: { api_token: { required: ["api_token"], optional: [] } },
  ads_management: { api_key: { required: ["base_url", "api_key"], optional: [] } },
  // Claude through an Anthropic-compatible gateway: ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_CUSTOM_HEADERS.
  anthropic: { gateway: { required: ["base_url", "auth_token"], optional: ["custom_headers"] } },
  gemini: { api_key: { required: ["api_key"], optional: [] } },
  // Gemini through a gateway: base_url and api_key are stored together, like the Claude gateway.
  gemini_gateway: { api_key: { required: ["base_url", "api_key"], optional: [] } },
  openai: { api_key: { required: ["api_key"], optional: [] } },
};

const MAX_SECRET_LENGTH = 16_384;

const credentialBodySchema = z.object({
  provider: z.enum(PROVIDERS),
  kind: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  secret: z.record(z.string().min(1).max(64), z.string().max(MAX_SECRET_LENGTH)),
});

export const credentialUpdateSchema = z.object({ status: z.enum(["active", "disabled"]) });

export interface CredentialDraft {
  readonly provider: Provider;
  readonly kind: string;
  readonly label: string;
  readonly secret: Readonly<Record<string, string>>;
}

export function parseCredentialDraft(body: unknown): CredentialDraft {
  const draft = parseBody(credentialBodySchema, body);
  const shape = SECRET_SHAPES[draft.provider][draft.kind];
  if (shape === undefined) throw authErrors.validation("kind");
  for (const name of Object.keys(draft.secret)) {
    if (!shape.required.includes(name) && !shape.optional.includes(name)) throw authErrors.validation(`secret.${name}`);
  }
  for (const name of shape.required) {
    if ((draft.secret[name] ?? "").trim() === "") throw authErrors.validation(`secret.${name}`);
  }
  return draft;
}

export const adAccountUpdateSchema = z.object({ is_tracked: z.boolean() });

const SEARCH_MAX_LENGTH = 100;
const platformCode = z.string().regex(/^[a-z][a-z0-9_]*$/);
const searchText = z.string().trim().min(1).max(SEARCH_MAX_LENGTH);

// The filter a bulk change applies to: the same one the list was filtered by, so "all" means all that were listed.
export const adAccountBulkTrackSchema = z.object({
  is_tracked: z.boolean(),
  platform: platformCode.optional(),
  q: searchText.optional(),
  current_is_tracked: z.boolean().optional(),
});
export const campaignAssignmentSchema = z.object({ app_id: z.uuid() });
export const adjustMappingSchema = z.object({ adjust_app_token: z.string().trim().min(1).max(64) });

export const idSchema = z.uuid();

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

const booleanQuery = z.enum(["true", "false"]).transform((value) => value === "true");

export const pageQuerySchema = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

export const adAccountListSchema = pageQuerySchema.extend({
  platform: platformCode.optional(),
  is_tracked: booleanQuery.optional(),
  q: searchText.optional(),
});

export function parseId(value: string, field: string): string {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) throw authErrors.validation(field);
  return parsed.data;
}
