import { Client } from "pg";

import { startChannelListener } from "./channel-listener";
import { HOUR_SYNC_CHANNEL } from "./hour-sync";
import { PgSchedulerStore } from "./pg-store";
import { connectTestPool, databaseUrl, describePostgres, PostgresFixtures } from "./testing/postgres-test-kit";

import type { ChannelListener } from "./channel-listener";
import type { Pool } from "pg";

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for a notification");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describePostgres("hour sync requests (TEST_DATABASE_URL with every migration)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let userId: string;
  let roleId: string;
  let listener: ChannelListener | null = null;

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    await fixtures.exclusive();
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name) VALUES ('it_hour_sync', 'it_hour_sync') RETURNING id",
    );
    roleId = role.rows[0]?.id ?? "";
    const user = await pool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash, role_id)
       VALUES ('it-hour-sync@example.test', 'Tester', 'x', $1) RETURNING id`,
      [roleId],
    );
    userId = user.rows[0]?.id ?? "";
  }, 130_000);

  afterAll(async () => {
    await listener?.close();
    await pool.query("DELETE FROM hour_sync_requests WHERE requested_by = $1", [userId]);
    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    await pool.query("DELETE FROM roles WHERE id = $1", [roleId]);
    await fixtures.cleanup();
    await pool.end();
  });

  const insert = (accountId: string, hours: number[]) =>
    pool.query(
      `INSERT INTO hour_sync_requests (requested_by, ad_account_id, reporting_date, hours)
       VALUES ($1, $2, '2026-12-12', $3), ($1, $2, '2026-12-13', $3)`,
      [userId, accountId, hours],
    );

  it("hands the open rows to the scheduler until they are marked handled", async () => {
    const store = new PgSchedulerStore(pool);
    const account = await fixtures.account("google");
    await insert(account.id, [7, 8]);

    const open = (await store.openHourSyncs()).filter((request) => request.adAccountId === account.id);
    expect(open.map((request) => [request.reportingDate, request.hours]).sort()).toEqual([
      ["2026-12-12", [7, 8]],
      ["2026-12-13", [7, 8]],
    ]);
    await store.finishHourSyncs(open.map((request) => request.id));
    expect((await store.openHourSyncs()).filter((request) => request.adAccountId === account.id)).toEqual([]);
  });

  it("refuses hours that do not exist", async () => {
    const account = await fixtures.account("google");
    await expect(insert(account.id, [24])).rejects.toThrow(/check constraint/);
    await expect(insert(account.id, [])).rejects.toThrow(/check constraint/);
  });

  it("notifies once per request, however many days it covers", async () => {
    const heard: string[] = [];
    listener = startChannelListener({
      channel: HOUR_SYNC_CHANNEL,
      name: "test",
      newClient: () => new Client({ connectionString: databaseUrl }),
      onNotify: (payload) => heard.push(payload),
      warn: () => undefined,
    });
    // LISTEN is issued asynchronously: a marker notified until it comes back shows the listener is in place.
    for (let attempt = 0; attempt < 50 && !heard.includes("ready"); attempt += 1) {
      await pool.query("SELECT pg_notify($1, 'ready')", [HOUR_SYNC_CHANNEL]);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const account = await fixtures.account("google");
    await insert(account.id, [1]);
    await pool.query("SELECT pg_notify($1, 'end')", [HOUR_SYNC_CHANNEL]);
    await waitFor(() => heard.includes("end"));
    expect(heard.filter((payload) => payload === "")).toHaveLength(1);
  });
});
