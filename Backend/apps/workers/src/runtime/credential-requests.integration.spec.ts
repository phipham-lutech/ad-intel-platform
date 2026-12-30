import { PgCredentialRequestSink } from "./credential-requests";
import { connectTestPool, describePostgres, PostgresFixtures } from "../scheduler/testing/postgres-test-kit";

import type { Pool } from "pg";

describePostgres("PgCredentialRequestSink on Postgres (needs TEST_DATABASE_URL with every migration applied)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    await fixtures.exclusive();
  }, 130_000);

  afterAll(async () => {
    await fixtures.cleanup();
    await pool.end();
  });

  it("adds to the stored day and skips a credential deleted in the meantime", async () => {
    const kept = await fixtures.credential("meta");
    const deleted = "99999999-9999-4999-8999-999999999999";
    const sink = new PgCredentialRequestSink(pool);
    await sink.add([{ credentialId: kept, day: "2026-12-29", requests: 3 }]);
    await sink.add([
      { credentialId: deleted, day: "2026-12-29", requests: 9 },
      { credentialId: kept, day: "2026-12-29", requests: 4 },
      { credentialId: kept, day: "2026-12-30", requests: 1 },
    ]);
    const stored = await pool.query(
      `SELECT day::text, requests::int FROM credential_request_days WHERE credential_id = ANY($1::uuid[]) ORDER BY day`,
      [[kept, deleted]],
    );
    expect(stored.rows).toEqual([
      { day: "2026-12-29", requests: 7 },
      { day: "2026-12-30", requests: 1 },
    ]);
  });
});
