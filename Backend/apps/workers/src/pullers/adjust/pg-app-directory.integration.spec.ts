import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgAdjustAppDirectory } from "./pg-app-directory";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) {
  console.warn("TEST_DATABASE_URL not set: PgAdjustAppDirectory integration tests are skipped");
}

suite("PgAdjustAppDirectory against Postgres", () => {
  let pool: Pool;
  const storeId = `com.example.adjustdir${randomUUID().slice(0, 8)}`;
  const mapped = { android: randomUUID(), ios: randomUUID() };
  const unmapped = randomUUID();
  const tokens = { android: `tok_${randomUUID().slice(0, 12)}`, ios: `tok_${randomUUID().slice(0, 12)}` };

  beforeAll(async () => {
    pool = new Pool({ connectionString: url ?? "" });
    for (const [os, id] of [
      ["android", mapped.android],
      ["ios", mapped.ios],
    ] as const) {
      await pool.query("INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1, $2, $3, $4, 'iaa')", [
        id,
        storeId,
        os,
        `Adjust directory ${os}`,
      ]);
      await pool.query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, $2)", [id, tokens[os]]);
    }
    await pool.query("INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1, $2, 'android', $3, 'iaa')", [
      unmapped,
      `${storeId}.unmapped`,
      "Adjust directory unmapped",
    ]);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM adjust_app_map WHERE app_id = ANY($1)", [[mapped.android, mapped.ios]]);
    await pool.query("DELETE FROM apps WHERE id = ANY($1)", [[mapped.android, mapped.ios, unmapped]]);
    await pool.end();
  });

  it("lists the apps with an Adjust app token and leaves out the ones without", async () => {
    const found = await new PgAdjustAppDirectory(pool).trackedApps();
    const ours = found.filter((app) => app.appId === mapped.android || app.appId === mapped.ios);
    expect(ours).toEqual([
      { appId: mapped.android, appToken: tokens.android, os: "android" },
      { appId: mapped.ios, appToken: tokens.ios, os: "ios" },
    ]);
    expect(found.some((app) => app.appId === unmapped)).toBe(false);
  });
});
