import { PgRecoveryStore } from "./store";
import { connectTestPool, describePostgres, PostgresFixtures } from "../scheduler/testing/postgres-test-kit";

import type { Pool } from "pg";

describePostgres("PgRecoveryStore on Postgres (needs TEST_DATABASE_URL with every migration applied)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let store: PgRecoveryStore;

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    store = new PgRecoveryStore(pool);
    await fixtures.exclusive();
  }, 130_000);

  afterAll(async () => {
    await fixtures.cleanup();
    await pool.end();
  });

  const failedWith = async (platform: string, code: string): Promise<string> => {
    const id = await fixtures.credential(platform, "error");
    await pool.query(
      `UPDATE credentials SET meta = jsonb_build_object('login_customer_id', '1', 'last_error_code', $2::text,
         'last_error', '{}'::jsonb) WHERE id = $1`,
      [id, code],
    );
    return id;
  };

  const rowOf = async (id: string): Promise<unknown> =>
    (await pool.query("SELECT status, meta FROM credentials WHERE id = $1", [id])).rows[0];

  it("lists the credentials in error, without the ones a probe cannot judge", async () => {
    const google = await failedWith("google", "GOOGLE_TOKEN_REJECTED");
    const others = [
      await failedWith("meta", "SECRET_UNREADABLE"),
      await failedWith("adjust", "ADJUST_FORBIDDEN"),
      await fixtures.credential("google", "disabled"),
      await fixtures.credential("google", "active"),
    ];
    const listed = await store.failed();
    expect(listed).toContainEqual({
      id: google,
      platform: "google",
      secretEnc: "enc",
      meta: { login_customer_id: "1", last_error_code: "GOOGLE_TOKEN_REJECTED", last_error: {} },
      errorCode: "GOOGLE_TOKEN_REJECTED",
    });
    expect(listed.filter(({ id }) => others.includes(id))).toEqual([]);
  });

  it("sets it to active and clears the error, keeping the rest of meta", async () => {
    const id = await failedWith("google", "GOOGLE_TOKEN_REJECTED");
    expect(await store.reactivate({ id, secretEnc: "enc" })).toBe(true);
    expect(await rowOf(id)).toEqual({ status: "active", meta: { login_customer_id: "1" } });
  });

  it("leaves a credential whose secret was replaced or that was disabled meanwhile", async () => {
    const replaced = await failedWith("google", "GOOGLE_TOKEN_REJECTED");
    const disabled = await fixtures.credential("google", "disabled");
    expect(await store.reactivate({ id: replaced, secretEnc: "old" })).toBe(false);
    expect(await store.reactivate({ id: disabled, secretEnc: "enc" })).toBe(false);
    expect(await rowOf(replaced)).toMatchObject({ status: "error" });
    expect(await rowOf(disabled)).toMatchObject({ status: "disabled" });
  });
});
