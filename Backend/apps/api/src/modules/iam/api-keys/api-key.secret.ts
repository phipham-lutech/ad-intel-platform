import { createHash, randomBytes } from "node:crypto";

const PREFIX_BYTES = 4;
const SECRET_BYTES = 32;

export interface GeneratedApiKey {
  prefix: string;
  // The whole key a Cost Consumer sends in X-Api-Key. Shown once, never stored.
  plain: string;
  hash: string;
}

// The stored hash is lowercase hex SHA-256 of the whole key string (prefix, dot, secret), so the Cost Export can
// authenticate with one lookup on api_keys.key_hash. A key carries 256 random bits, which makes a slow password hash
// unnecessary.
export function hashApiKey(plain: string): string {
  return createHash("sha256").update(plain, "utf8").digest("hex");
}

export function generateApiKey(): GeneratedApiKey {
  const prefix = `aik_${randomBytes(PREFIX_BYTES).toString("hex")}`;
  const plain = `${prefix}.${randomBytes(SECRET_BYTES).toString("base64url")}`;
  return { prefix, plain, hash: hashApiKey(plain) };
}
