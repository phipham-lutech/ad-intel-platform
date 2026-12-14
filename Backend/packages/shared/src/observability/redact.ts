export const REDACTED = "[redacted]";

const MIN_SECRET_LENGTH = 8;
const MAX_DEPTH = 12;
const SENSITIVE_KEY_PARTS = [
  "authorization",
  "cookie",
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "privatekey",
  "credential",
  "sessionid",
];
const CREDENTIAL_PARAM =
  "access_token|refresh_token|id_token|token|api[_-]?key|apikey|client_secret|secret|password|passwd|authorization";

const STRING_RULES: readonly (readonly [RegExp, string])[] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  [new RegExp(`(["']?(?:${CREDENTIAL_PARAM})["']?\\s*:\\s*\\\\?")[^"\\\\]*(\\\\?")`, "gi"), `$1${REDACTED}$2`],
  [new RegExp(`\\b((?:${CREDENTIAL_PARAM})=)[^&\\s"']+`, "gi"), `$1${REDACTED}`],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, REDACTED],
  [/\bEAA[A-Za-z0-9]{16,}/g, REDACTED],
];

export function scrubString(text: string, secrets: readonly string[] = []): string {
  let result = text;
  for (const [pattern, replacement] of STRING_RULES) result = result.replace(pattern, replacement);
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) result = result.split(secret).join(REDACTED);
  }
  return result;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SENSITIVE_KEY_PARTS.some((part) => normalized.includes(part));
}

function redactInner(value: unknown, secrets: readonly string[], depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return scrubString(value, secrets);
  if (typeof value !== "object" || value === null) return value;
  if (depth >= MAX_DEPTH || seen.has(value)) return REDACTED;
  seen.add(value);
  const result: unknown = Array.isArray(value)
    ? value.map((item: unknown) => redactInner(item, secrets, depth + 1, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, member]) => [
          key,
          isSensitiveKey(key) && typeof member !== "number" && typeof member !== "boolean" && member !== null
            ? REDACTED
            : redactInner(member, secrets, depth + 1, seen),
        ]),
      );
  seen.delete(value);
  return result;
}

export function redactValue(value: unknown, secrets: readonly string[] = []): unknown {
  return redactInner(value, secrets, 0, new WeakSet());
}

const SECRET_ENV_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|ENCRYPTION_?KEY)|_URL$/i;

export function secretsFromEnv(source: Readonly<Record<string, string | undefined>>): string[] {
  const found = new Set<string>();
  for (const [name, value] of Object.entries(source)) {
    if (value && SECRET_ENV_NAME.test(name)) found.add(value);
  }
  return [...found];
}
