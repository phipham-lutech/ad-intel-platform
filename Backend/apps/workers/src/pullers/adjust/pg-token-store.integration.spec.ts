import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgAdjustTokenStore } from "./pg-token-store";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) {
  console.warn("TEST_DATABASE_URL not set: PgAdjustTokenStore integration tests are skipped");
}

suite("PgAdjustTokenStore against Postgres", () => {
  let pool: Pool;
  const prefix = `com.example.tokenstore${randomUUID().slice(0, 8)}`;
  const ids = { manual: randomUUID(), free: randomUUID(), other: randomUUID() };
  const manualToken = `man${randomUUID().slice(0, 9)}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url ?? "" });
    for (const [key, id] of Object.entries(ids)) {
      await pool.query("INSERT INTO apps (id, store_id, os, name) VALUES ($1, $2, 'android', $3)", [
        id,
        `${prefix}.${key}`,
        `Token store ${key}`,
      ]);
    }
    await pool.query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, $2)", [
      ids.manual,
      manualToken,
    ]);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM adjust_app_map WHERE app_id = ANY($1)", [Object.values(ids)]);
    await pool.query("DELETE FROM apps WHERE id = ANY($1)", [Object.values(ids)]);
    await pool.end();
  });

  it("offers only the Apps without a token and lists the held tokens", async () => {
    const store = new PgAdjustTokenStore(pool);
    const unmapped = (await store.unmappedApps()).filter((app) => app.storeId.startsWith(prefix));
    expect(unmapped).toEqual([
      { appId: ids.free, storeId: `${prefix}.free`, os: "android" },
      { appId: ids.other, storeId: `${prefix}.other`, os: "android" },
    ]);
    expect((await store.heldTokens()).has(manualToken)).toBe(true);
  });

  it("saves a match as auto and never replaces a manual token or takes a held one", async () => {
    const store = new PgAdjustTokenStore(pool);
    const freeToken = `auto${randomUUID().slice(0, 8)}`;
    const saved = await store.saveMatches([
      { appId: ids.free, appToken: freeToken },
      { appId: ids.manual, appToken: `x${randomUUID().slice(0, 8)}` },
      { appId: ids.other, appToken: manualToken },
    ]);
    expect(saved).toBe(1);
    const rows = await pool.query<{ app_id: string; adjust_app_token: string; source: string }>(
      "SELECT app_id, adjust_app_token, source FROM adjust_app_map WHERE app_id = ANY($1) ORDER BY source, app_id",
      [Object.values(ids)],
    );
    expect(rows.rows).toEqual([
      { app_id: ids.free, adjust_app_token: freeToken, source: "auto" },
      { app_id: ids.manual, adjust_app_token: manualToken, source: "manual" },
    ]);
  });
});
