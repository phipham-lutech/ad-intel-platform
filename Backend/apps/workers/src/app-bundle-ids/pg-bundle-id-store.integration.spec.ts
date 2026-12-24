import { randomInt, randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgBundleIdStore } from "./pg-bundle-id-store";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) {
  console.warn("TEST_DATABASE_URL not set: PgBundleIdStore integration tests are skipped");
}

suite("PgBundleIdStore against Postgres", () => {
  let pool: Pool;
  const base = 9_000_000_000 + randomInt(100_000_000) * 10;
  const tag = `com.example.bundle${randomUUID().slice(0, 8)}`;
  const app = (offset: number) => ({ appId: randomUUID(), storeId: String(base + offset) });
  const [free, manual, edited, taker] = [app(0), app(1), app(2), app(3)];
  const android = { appId: randomUUID(), storeId: `${tag}.android` };
  const all = [free, manual, edited, taker, android];

  beforeAll(async () => {
    pool = new Pool({ connectionString: url ?? "" });
    for (const { appId, storeId } of all) {
      await pool.query("INSERT INTO apps (id, store_id, os, name, bundle_id) VALUES ($1, $2, $3, $2, $4)", [
        appId,
        storeId,
        appId === android.appId ? "android" : "ios",
        appId === manual.appId ? `${tag}.manual` : null,
      ]);
    }
  });

  afterAll(async () => {
    await pool.query("DELETE FROM apps WHERE id = ANY($1)", [all.map(({ appId }) => appId)]);
    await pool.end();
  });

  it("offers only the iOS Apps without a bundle ID", async () => {
    const ids = new Set<string>(all.map(({ appId }) => appId));
    const offered = await new PgBundleIdStore(pool).iosAppsWithoutBundleId();
    expect(offered.filter(({ appId }) => ids.has(appId))).toEqual([free, edited, taker]);
  });

  it("keeps an entered bundle ID, skips an edited Store ID and never takes one that is held", async () => {
    const saved = await new PgBundleIdStore(pool).save([
      { ...free, bundleId: `${tag}.free` },
      { ...manual, bundleId: `${tag}.other` },
      { ...edited, storeId: "1", bundleId: `${tag}.edited` },
      { ...taker, bundleId: `${tag}.manual` },
    ]);
    expect(saved).toBe(1);
    const rows = await pool.query<{ store_id: string; bundle_id: string | null }>(
      "SELECT store_id, bundle_id FROM apps WHERE id = ANY($1) AND os = 'ios' ORDER BY store_id",
      [all.map(({ appId }) => appId)],
    );
    expect(rows.rows.map((row) => row.bundle_id)).toEqual([`${tag}.free`, `${tag}.manual`, null, null]);
  });
});
