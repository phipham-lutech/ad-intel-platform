import { LLM_MODEL_CATALOG, LLM_PROVIDERS } from "@adintel/llm-gateway";

import type { LlmProvider } from "@adintel/llm-gateway";

// Starting limits, same as LlmKeyService. Kept here so the backfill does not depend on the Nest module.
export const BACKFILL_LIMITS: Readonly<Record<LlmProvider, { rpm: number; tpm: number; rpd: number }>> = {
  gemini: { rpm: 60, tpm: 1_000_000, rpd: 1500 },
  gemini_gateway: { rpm: 60, tpm: 1_000_000, rpd: 1500 },
  openai: { rpm: 60, tpm: 150_000, rpd: 10_000 },
  anthropic: { rpm: 50, tpm: 400_000, rpd: 5000 },
};

export interface LegacyCredentialRow {
  readonly id: string;
  readonly platform_code: string;
  readonly kind: string;
  readonly status: string;
  readonly secret_enc: string;
  readonly label: string | null;
}

export interface BackfillItem {
  readonly credentialId: string;
  readonly provider: LlmProvider;
  readonly label: string;
  readonly secretEnc: string;
  readonly keyLast4: string;
  readonly model: string;
  readonly rpmLimit: number;
  readonly tpmLimit: number;
  readonly rpdLimit: number;
}

export interface BackfillSkip {
  readonly credentialId: string;
  readonly reason: "already_copied" | "decrypt_failed" | "unsupported_shape";
}

export interface BackfillPlan {
  readonly items: readonly BackfillItem[];
  readonly skipped: readonly BackfillSkip[];
}

const LLM_PLATFORMS: ReadonlySet<string> = new Set(LLM_PROVIDERS);

function defaultModel(provider: LlmProvider): string {
  const entry = LLM_MODEL_CATALOG.find((candidate) => candidate.provider === provider);
  if (entry === undefined) throw new Error(`no model in the catalog for ${provider}`);
  return entry.model;
}

// Same rule as LlmKeyService: the api key, or the gateway auth token for Claude.
function lastFourOf(stored: Readonly<Record<string, string>>): string | null {
  const value = stored.api_key ?? stored.auth_token;
  return value === undefined || value.length === 0 ? null : value.slice(-4);
}

// Decides what to copy without writing anything. `decrypt` returns the stored fields, or null when the
// secret cannot be read. `existingSecrets` holds secret_enc values already in llm_keys, so a second run skips them.
export function planLlmKeyBackfill(
  rows: readonly LegacyCredentialRow[],
  decrypt: (secretEnc: string) => Readonly<Record<string, string>> | null,
  existingSecrets: ReadonlySet<string>,
  takenLabels: ReadonlySet<string>,
): BackfillPlan {
  const items: BackfillItem[] = [];
  const skipped: BackfillSkip[] = [];
  const taken = new Set(takenLabels);
  for (const row of rows) {
    if (row.status !== "active" || !LLM_PLATFORMS.has(row.platform_code)) continue;
    const provider = row.platform_code as LlmProvider;
    if (existingSecrets.has(row.secret_enc)) {
      skipped.push({ credentialId: row.id, reason: "already_copied" });
      continue;
    }
    const fields = decrypt(row.secret_enc);
    if (fields === null) {
      skipped.push({ credentialId: row.id, reason: "decrypt_failed" });
      continue;
    }
    const keyLast4 = lastFourOf(fields);
    if (keyLast4 === null) {
      skipped.push({ credentialId: row.id, reason: "unsupported_shape" });
      continue;
    }
    const base = (row.label ?? "").trim() || `${provider} ${keyLast4}`;
    const label = uniqueLabel(provider, base, taken);
    taken.add(`${provider}\u0000${label}`);
    const limits = BACKFILL_LIMITS[provider];
    items.push({
      credentialId: row.id,
      provider,
      label,
      secretEnc: row.secret_enc,
      keyLast4,
      model: defaultModel(provider),
      rpmLimit: limits.rpm,
      tpmLimit: limits.tpm,
      rpdLimit: limits.rpd,
    });
  }
  return { items, skipped };
}

// llm_keys has UNIQUE (provider, label): add " (2)", " (3)"... when a name is already used.
function uniqueLabel(provider: LlmProvider, base: string, taken: Set<string>): string {
  const clipped = base.slice(0, 100);
  let candidate = clipped;
  for (let n = 2; taken.has(`${provider}\u0000${candidate}`); n += 1) {
    const suffix = ` (${String(n)})`;
    candidate = clipped.slice(0, 100 - suffix.length) + suffix;
  }
  return candidate;
}
