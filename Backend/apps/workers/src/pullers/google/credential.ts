import { SecretUnreadableError, normalizeCustomerId, type ServiceAccountKey } from "@adintel/platform-clients";
import { z } from "zod";

import { GoogleCredentialError } from "./errors";

import type { GoogleCredentialRecord } from "./types";

// The secret is read as the service account JSON (client_email, private_key, token_uri); the MCC login id and the
// developer token come from the secret or from credentials.meta, because CON-002 has not fixed the stored layout.
// UNVERIFIED(SPK-001): whether Google Ads needs a developer-token header, taken from the credential when present
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

export const CREDENTIAL_SECRET_UNREADABLE = "SECRET_UNREADABLE";
export const CREDENTIAL_SECRET_INVALID = "GOOGLE_KEY_INVALID";

const keySchema = z.looseObject({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  token_uri: z.string().min(1).optional(),
});

const secretSchema = keySchema.extend({
  login_customer_id: z.union([z.string(), z.number()]).optional(),
  developer_token: z.string().min(1).optional(),
});

// The API stores { service_account_json: "<key file as text>", login_customer_id, developer_token }; the key file
// itself (flat layout) is still accepted.
const wrappedSchema = z.looseObject({
  service_account_json: z.string().min(1),
  login_customer_id: z.union([z.string(), z.number()]).optional(),
  developer_token: z.string().min(1).optional(),
});

const metaSchema = z.looseObject({
  login_customer_id: z.union([z.string(), z.number()]).optional(),
  developer_token: z.string().min(1).optional(),
});

export interface GoogleAccess {
  key: ServiceAccountKey;
  loginCustomerId: string | null;
  developerToken: string | null;
}

export interface SecretReader {
  decrypt(stored: string): string;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function unwrapSecret(plain: string): unknown {
  const parsed = parseJson(plain);
  const wrapped = wrappedSchema.safeParse(parsed);
  if (!wrapped.success) return parsed;
  const key = parseJson(wrapped.data.service_account_json);
  if (typeof key !== "object" || key === null) return null;
  return {
    ...key,
    ...(wrapped.data.login_customer_id === undefined ? {} : { login_customer_id: wrapped.data.login_customer_id }),
    ...(wrapped.data.developer_token === undefined ? {} : { developer_token: wrapped.data.developer_token }),
  };
}

export function readGoogleAccess(credential: GoogleCredentialRecord, reader: SecretReader): GoogleAccess {
  let plain: string;
  try {
    plain = reader.decrypt(credential.secretEnc);
  } catch (error) {
    if (error instanceof SecretUnreadableError) {
      throw new GoogleCredentialError(CREDENTIAL_SECRET_UNREADABLE, credential.id);
    }
    throw error;
  }
  const secret = secretSchema.safeParse(unwrapSecret(plain));
  const meta = metaSchema.safeParse(credential.meta);
  if (!secret.success) {
    throw new GoogleCredentialError(CREDENTIAL_SECRET_INVALID, credential.id);
  }
  const rawLogin = secret.data.login_customer_id ?? (meta.success ? meta.data.login_customer_id : undefined);
  const loginCustomerId = rawLogin === undefined ? null : normalizeCustomerId(String(rawLogin));
  if (rawLogin !== undefined && loginCustomerId === null) {
    throw new GoogleCredentialError(CREDENTIAL_SECRET_INVALID, credential.id);
  }
  return {
    key: {
      clientEmail: secret.data.client_email,
      privateKey: secret.data.private_key,
      tokenUri: secret.data.token_uri ?? DEFAULT_TOKEN_URI,
    },
    loginCustomerId,
    developerToken: secret.data.developer_token ?? (meta.success ? (meta.data.developer_token ?? null) : null),
  };
}
