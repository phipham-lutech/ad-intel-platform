import { SecretCipher } from "@adintel/platform-clients";
import { Pool } from "pg";

import { planLlmKeyBackfill } from "./llm-key-backfill";
import { loadApiEnv } from "../../../env";

import type { LegacyCredentialRow } from "./llm-key-backfill";

// One-time copy of the active LLM credentials into llm_keys. Dry run unless --apply is given.
// Never prints secrets: only ids, labels, the last four characters and the model.
const USAGE = "Usage: llm-key-backfill [--apply]\nWithout --apply nothing is written; the transaction is rolled back.";

async function run(): Promise<number> {
  const apply = process.argv.slice(2).includes("--apply");
  if (process.argv.slice(2).some((arg) => arg !== "--apply")) {
    console.error(USAGE);
    return 2;
  }
  const env = loadApiEnv();
  if (!env.DATABASE_URL || !env.CREDENTIAL_ENCRYPTION_KEY) {
    console.error("DATABASE_URL and CREDENTIAL_ENCRYPTION_KEY are required");
    return 2;
  }
  const cipher = new SecretCipher(env.CREDENTIAL_ENCRYPTION_KEY);
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Lock both sides so a concurrent admin write cannot race the copy.
    await client.query("LOCK TABLE credentials, llm_keys IN SHARE ROW EXCLUSIVE MODE");
    const credentials = await client.query<LegacyCredentialRow>(
      `SELECT id, platform_code, kind, status, secret_enc, meta ->> 'label' AS label
       FROM credentials WHERE platform_code IN ('gemini', 'openai', 'anthropic') AND status = 'active'
       ORDER BY created_at, id`,
    );
    const existing = await client.query<{ secret_enc: string; provider: string; label: string }>(
      "SELECT secret_enc, provider, label FROM llm_keys",
    );
    const takenLabels = new Set(existing.rows.map((row) => `${row.provider}\u0000${row.label}`));
    const existingSecrets = new Set(existing.rows.map((row) => row.secret_enc));
    const plan = planLlmKeyBackfill(
      credentials.rows,
      (secretEnc) => {
        try {
          return JSON.parse(cipher.decrypt(secretEnc)) as Record<string, string>;
        } catch {
          return null;
        }
      },
      existingSecrets,
      takenLabels,
    );

    for (const item of plan.items) {
      const line = `copy  ${item.provider.padEnd(9)} ${item.label}  ••••${item.keyLast4}`;
      console.log(`${line}  model=${item.model}  (credential ${item.credentialId})`);
    }
    for (const skip of plan.skipped) {
      console.log(`skip  credential ${skip.credentialId}  reason=${skip.reason}`);
    }
    const mode = apply ? "apply" : "dry-run";
    console.log(`${String(plan.items.length)} to copy, ${String(plan.skipped.length)} skipped, mode=${mode}`);

    if (!apply) {
      await client.query("ROLLBACK");
      return plan.skipped.some((skip) => skip.reason === "decrypt_failed") ? 1 : 0;
    }
    for (const item of plan.items) {
      await client.query(
        `INSERT INTO llm_keys (provider, label, secret_enc, key_last4, model, status, rpm_limit, tpm_limit, rpd_limit)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8)`,
        [
          item.provider,
          item.label,
          item.secretEnc,
          item.keyLast4,
          item.model,
          item.rpmLimit,
          item.tpmLimit,
          item.rpdLimit,
        ],
      );
    }
    await client.query("COMMIT");
    return plan.skipped.some((skip) => skip.reason === "decrypt_failed") ? 1 : 0;
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("backfill failed, nothing was written:", error instanceof Error ? error.message : "unknown error");
    return 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.exitCode = 1;
  },
);
