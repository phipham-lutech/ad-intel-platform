import { Pool } from "pg";

import { SqlLlmKeyStore } from "./key-store";

import type { KeyFailureWrite } from "./key-store";

const url = process.env.LLM_GATEWAY_TEST_DATABASE_URL;
const suite = url === undefined ? describe.skip : describe;

const LABEL = "it-key-store";
const UNTIL = new Date("2026-12-30T04:00:00.000Z");
const REFUSED: KeyFailureWrite = { status: "error", cooldownUntil: null, errorCode: "invalid_key" };
const TIMED_OUT: KeyFailureWrite = { status: null, cooldownUntil: null, errorCode: "transient" };
const RATE_LIMITED: KeyFailureWrite = { status: "cooling", cooldownUntil: UNTIL, errorCode: "quota_minute" };

suite("SqlLlmKeyStore.applyFailure on Postgres (needs a migrated LLM_GATEWAY_TEST_DATABASE_URL)", () => {
  const pool = new Pool({ connectionString: url ?? "" });
  const store = new SqlLlmKeyStore(pool, (stored) => stored);

  const clean = async (): Promise<void> => {
    await pool.query("DELETE FROM llm_keys WHERE label = $1", [LABEL]);
  };

  const insert = async (): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO llm_keys (provider, label, secret_enc, key_last4, model, rpm_limit, tpm_limit, rpd_limit)
       VALUES ('gemini', $1, 'v1:key', '0000', 'gemini-test', 1, 1, 1) RETURNING id`,
      [LABEL],
    );
    return result.rows[0]?.id ?? "";
  };

  const after = async (...writes: KeyFailureWrite[]): Promise<unknown> => {
    const id = await insert();
    for (const write of writes) await store.applyFailure(id, write);
    const result = await pool.query<Record<string, unknown>>(
      "SELECT status, cooldown_until, last_error_code FROM llm_keys WHERE id = $1",
      [id],
    );
    return result.rows[0];
  };

  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  it.each([
    ["times out", TIMED_OUT],
    ["is rate limited", RATE_LIMITED],
  ])("keeps the reason of a refused key when a call that started earlier %s", async (_name, late) => {
    expect(await after(REFUSED, late)).toEqual({
      status: "error",
      cooldown_until: null,
      last_error_code: "invalid_key",
    });
  });

  it("still records a failure on a key that works or cools down", async () => {
    expect(await after(TIMED_OUT)).toMatchObject({ status: "active", last_error_code: "transient" });
    await clean();
    expect(await after(RATE_LIMITED)).toEqual({
      status: "cooling",
      cooldown_until: UNTIL,
      last_error_code: "quota_minute",
    });
    await clean();
    expect(await after(RATE_LIMITED, REFUSED)).toEqual({
      status: "error",
      cooldown_until: null,
      last_error_code: "invalid_key",
    });
  });
});
