import { Client } from "pg";

import { connectTestPool, databaseUrl, describePostgres, PostgresFixtures } from "./testing/postgres-test-kit";
import { startTrackedAccountListener } from "./tracked-listener";

import type { ChannelListener } from "./channel-listener";
import type { Pool } from "pg";

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for a notification");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describePostgres("tracked Ad Account trigger and listener (TEST_DATABASE_URL with every migration)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let listener: ChannelListener;
  const tracked: string[] = [];

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    await fixtures.exclusive();
    listener = startTrackedAccountListener({
      newClient: () => new Client({ connectionString: databaseUrl }),
      onTracked: (id) => {
        tracked.push(id);
        return Promise.resolve();
      },
      warn: () => undefined,
    });
  }, 130_000);

  afterAll(async () => {
    await listener.close();
    await fixtures.cleanup();
    await pool.end();
  });

  it("notifies once when an account starts being tracked, and not when it already was", async () => {
    const account = await fixtures.account("meta", { tracked: false });
    // LISTEN is issued asynchronously: a marker notified until it comes back shows the listener is in place.
    const ready = `ready-${account.id}`;
    for (let attempt = 0; attempt < 50 && !tracked.includes(ready); attempt += 1) {
      await pool.query("SELECT pg_notify('ad_account_tracked', $1)", [ready]);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    tracked.length = 0;

    await pool.query("UPDATE ad_accounts SET is_tracked = true WHERE id = $1", [account.id]);
    await waitFor(() => tracked.includes(account.id));
    await pool.query("UPDATE ad_accounts SET is_tracked = true, name = name || ' renamed' WHERE id = $1", [account.id]);
    await pool.query("UPDATE ad_accounts SET is_tracked = false WHERE id = $1", [account.id]);
    await pool.query("SELECT pg_notify('ad_account_tracked', 'end-marker')");
    await waitFor(() => tracked.includes("end-marker"));

    expect(tracked.filter((id) => id === account.id)).toHaveLength(1);
  });
});
