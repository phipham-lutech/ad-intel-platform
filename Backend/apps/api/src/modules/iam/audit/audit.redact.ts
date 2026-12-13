export const MASK = "***";

const MAX_DEPTH = 10;
const SECRET_WORDS = new Set([
  "password",
  "passwords",
  "passwd",
  "passphrase",
  "secret",
  "secrets",
  "token",
  "tokens",
  "authorization",
  "credential",
  "credentials",
  "totp",
  "otp",
  "recovery",
  "cookie",
  "hash",
  "signature",
  "apikey",
]);
const SECRET_PAIRS = new Set(["api_key", "private_key", "access_key", "secret_key", "signing_key"]);
// A bare "code" is the TOTP code of /auth/2fa/verify, /auth/2fa/disable and /auth/step-up. Compound names such as
// currency_code stay readable.
const SECRET_EXACT = new Set(["code", "codes"]);
const SAFE_SUFFIX = /_(id|ids|at|count)$/;

function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
}

export function isSecretKey(key: string): boolean {
  const parts = words(key);
  if (SECRET_EXACT.has(parts.join("_"))) return true;
  if (SAFE_SUFFIX.test(parts.join("_"))) return false;
  if (parts.some((part) => SECRET_WORDS.has(part))) return true;
  return parts.some((part, index) => {
    const next = parts[index + 1];
    return next !== undefined && SECRET_PAIRS.has(`${part}_${next}`);
  });
}

function redact(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return MASK;
  if (Array.isArray(value)) return value.map((item: unknown) => redact(item, depth + 1));
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = isSecretKey(key) && child !== undefined ? MASK : redact(child, depth + 1);
  }
  return result;
}

export function redactSecrets(value: unknown): unknown {
  return redact(value, 0);
}
