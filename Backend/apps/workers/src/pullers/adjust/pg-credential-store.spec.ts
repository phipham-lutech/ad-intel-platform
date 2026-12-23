import { PgAdjustCredentialStore } from "./pg-credential-store";

import type { Pool } from "pg";

const CREDENTIAL_ID = "00000000-0000-0000-0000-0000000000c1";

function poolReturning(rows: unknown[]): { pool: Pick<Pool, "query">; calls: () => unknown[][] } {
  const query = jest.fn(() => Promise.resolve({ rows }));
  return {
    pool: { query } as unknown as Pick<Pool, "query">,
    calls: () => query.mock.calls,
  };
}

const decrypt = (stored: string): string => stored.replace(/^enc:/, "");

describe("PgAdjustCredentialStore", () => {
  it("reads the api token of the newest active Adjust credential", async () => {
    const { pool, calls } = poolReturning([{ id: CREDENTIAL_ID, secret_enc: 'enc:{"api_token":"tok-1"}' }]);

    expect(await new PgAdjustCredentialStore(pool, decrypt).activeToken()).toBe("tok-1");
    const sql = String(calls()[0]?.[0]);
    expect(sql).toMatch(/platform_code = 'adjust'/);
    expect(sql).toMatch(/status = 'active'/);
  });

  it("answers null when no Adjust credential is active", async () => {
    expect(await new PgAdjustCredentialStore(poolReturning([]).pool, decrypt).activeToken()).toBeNull();
  });

  it("answers null when the stored secret holds no api token, without echoing the secret", async () => {
    const store = new PgAdjustCredentialStore(
      poolReturning([{ id: CREDENTIAL_ID, secret_enc: 'enc:{"other":"x"}' }]).pool,
      decrypt,
    );

    expect(await store.activeToken()).toBeNull();
  });

  it("marks the credential it served as error when Adjust rejects the token", async () => {
    const { pool, calls } = poolReturning([{ id: CREDENTIAL_ID, secret_enc: 'enc:{"api_token":"tok-1"}' }]);
    const store = new PgAdjustCredentialStore(pool, decrypt, () => new Date("2026-12-14T10:00:00.000Z"));

    await store.activeToken();
    await store.markRejected("ADJUST_TOKEN_REJECTED");

    const [sql, params] = calls()[1] ?? [];
    expect(String(sql)).toMatch(/SET status = 'error'/);
    expect(String(sql)).toMatch(/'last_error_code', \$3::text/);
    expect(params).toEqual([
      CREDENTIAL_ID,
      JSON.stringify({ at: "2026-12-14T10:00:00.000Z", code: "ADJUST_TOKEN_REJECTED" }),
      "ADJUST_TOKEN_REJECTED",
    ]);
  });

  it("marks nothing when it never served a credential", async () => {
    const { pool, calls } = poolReturning([]);

    await new PgAdjustCredentialStore(pool, decrypt).markRejected("ADJUST_TOKEN_REJECTED");

    expect(calls()).toHaveLength(0);
  });
});
