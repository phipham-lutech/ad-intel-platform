import { Pool } from "pg";

import { PgLlmKeyRepository } from "./pg-llm-key-repository";

import type { LlmKeyTestOutcome } from "./llm-key.repository";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgLlmKeyRepository integration skipped");

const LABEL = "it-llm-key-repository";
const NOW = new Date("2026-12-30T03:00:00.000Z");
const SINCE = { gemini: NOW, gemini_gateway: NOW, openai: NOW, anthropic: NOW };
const NO_VERDICT: LlmKeyTestOutcome = { status: null, errorCode: "transient", now: NOW };

suite("PgLlmKeyRepository.recordTest against Postgres", () => {
  let pool: Pool;
  let keys: PgLlmKeyRepository;

  const clean = async (): Promise<void> => {
    await pool.query("DELETE FROM llm_keys WHERE label = $1", [LABEL]);
  };

  const insert = async (status: string, code: string | null): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO llm_keys (provider, label, secret_enc, key_last4, model, status, last_error_code,
                             rpm_limit, tpm_limit, rpd_limit)
       VALUES ('gemini', $1, 'v1:key', '0000', 'gemini-test', $2, $3, 1, 1, 1) RETURNING id`,
      [LABEL, status, code],
    );
    return result.rows[0]?.id ?? "";
  };

  beforeAll(() => {
    pool = new Pool({ connectionString: url ?? "" });
    keys = new PgLlmKeyRepository(pool);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  it("keeps the reason of a refused key when the test cannot reach the provider", async () => {
    const id = await insert("error", "invalid_key");
    expect(await keys.recordTest(id, NO_VERDICT, SINCE)).toMatchObject({
      status: "error",
      lastErrorCode: "invalid_key",
      lastTestedAt: NOW,
    });
  });

  it("records an unreachable provider on a key that is not in error", async () => {
    const id = await insert("active", null);
    expect(await keys.recordTest(id, NO_VERDICT, SINCE)).toMatchObject({
      status: "active",
      lastErrorCode: "transient",
    });
  });

  it("clears the reason once a test succeeds", async () => {
    const id = await insert("error", "invalid_key");
    expect(await keys.recordTest(id, { status: "active", errorCode: null, now: NOW }, SINCE)).toMatchObject({
      status: "active",
      lastErrorCode: null,
    });
  });
});
