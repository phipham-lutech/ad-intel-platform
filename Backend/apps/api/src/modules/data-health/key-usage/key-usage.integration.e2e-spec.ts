import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgKeyUsageRepository } from "./pg-key-usage-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../../iam/auth/testing/database-test-lock";

import type { DatabaseTestLock } from "../../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

if (!databaseUrl) console.warn("TEST_DATABASE_URL not set: key usage integration skipped");

const TAG = "key-usage-test-";

suite("key usage against real Postgres", () => {
  let pool: Pool;
  let lock: DatabaseTestLock;
  let repository: PgKeyUsageRepository;

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM llm_key_attempts WHERE llm_key_id IN (SELECT id FROM llm_keys WHERE label LIKE $1)", [
      `${TAG}%`,
    ]);
    await pool.query("DELETE FROM llm_keys WHERE label LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM credentials WHERE kind LIKE $1", [`${TAG}%`]);
  }

  async function addCredential(platform: string, createdAt: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc, meta, status, created_at)
       VALUES ($1, $2, 'enc', $3, 'error', $4) RETURNING id`,
      [platform, `${TAG}token`, JSON.stringify({ label: `${TAG}key`, last_error_code: "META_190" }), createdAt],
    );
    return result.rows[0]?.id ?? "";
  }

  async function addAiKey(createdAt: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO llm_keys (provider, label, secret_enc, key_last4, model, rpm_limit, tpm_limit, rpd_limit, created_at)
       VALUES ('gemini', $1, 'enc', '1234', 'gemini-2.5-flash', 60, 1000, 1500, $2) RETURNING id`,
      [`${TAG}${randomUUID()}`, createdAt],
    );
    return result.rows[0]?.id ?? "";
  }

  beforeAll(async () => {
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    pool = new Pool({ connectionString: databaseUrl });
    repository = new PgKeyUsageRepository(pool);
    await cleanup();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    await pool.end();
    await lock.release();
  });

  it("counts a platform key from its first counted day and leaves out AI keys kept in credentials", async () => {
    const old = await addCredential("meta", "2026-01-01T00:00:00Z");
    const moved = await addCredential("gemini", "2026-01-01T00:00:00Z");
    await pool.query(
      `INSERT INTO credential_request_days (credential_id, day, requests)
       VALUES ($1, '2026-02-01', 7), ($1, '2026-02-03', 9)`,
      [old],
    );
    const later = await addCredential("meta", "2027-06-01T18:00:00Z");

    const keys = new Map((await repository.listKeys()).map((key) => [key.id, key]));
    expect(keys.get(old)).toEqual({
      id: old,
      type: "platform",
      provider: "meta",
      label: `${TAG}key`,
      status: "error",
      lastErrorCode: "META_190",
      cooldownUntil: null,
      countedFrom: "2026-02-01",
    });
    expect(keys.get(later)?.countedFrom).toBe("2027-06-02");
    expect(keys.has(moved)).toBe(false);
    expect(await repository.requestsByDay("2026-02-02", "2026-02-28", old)).toEqual([
      { keyId: old, date: "2026-02-03", requests: 9 },
    ]);
  });

  it("splits the calls of an AI key at midnight in UTC+7", async () => {
    const key = await addAiKey("2026-02-01T00:00:00Z");
    for (const at of ["2026-02-03T16:59:59Z", "2026-02-03T17:00:00Z", "2026-02-04T16:59:59Z", "2026-02-04T17:00:00Z"]) {
      await pool.query(
        `INSERT INTO llm_key_attempts (llm_key_id, provider, model, purpose, outcome, attempt_no, created_at)
         VALUES ($1, 'gemini', 'gemini-2.5-flash', 'CREATIVE_ATTRIBUTES', 'ok', 1, $2)`,
        [key, at],
      );
    }
    expect((await repository.listKeys()).find((row) => row.id === key)).toMatchObject({
      type: "ai",
      provider: "gemini",
      countedFrom: "2026-02-01",
    });
    expect(await repository.requestsByDay("2026-02-03", "2026-02-04", key)).toEqual([
      { keyId: key, date: "2026-02-03", requests: 1 },
      { keyId: key, date: "2026-02-04", requests: 2 },
    ]);
    const everyKey = await repository.requestsByDay("2026-02-04", "2026-02-04");
    expect(everyKey).toContainEqual({ keyId: key, date: "2026-02-04", requests: 2 });
  });
});
