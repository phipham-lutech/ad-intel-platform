import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgRevenueSettingsRepository } from "./pg-revenue-settings-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../../iam/auth/testing/database-test-lock";

import type { RevenueSettingsRecord } from "./revenue-settings.repository";
import type { DatabaseTestLock } from "../../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

if (!databaseUrl) console.warn("TEST_DATABASE_URL not set: revenue settings repository integration skipped");

const TAG = "rev001-it-";

const SETTINGS: RevenueSettingsRecord = {
  priceBasis: "gross_incl_tax",
  taxRate: "0.1",
  refundRate: "0.02",
  iapVerified: true,
  fees: [
    { stream: "iap", effectiveFrom: "2026-01-01", rate: "0.15" },
    { stream: "iap", effectiveFrom: "2026-07-01", rate: "0.3" },
    { stream: "sub", effectiveFrom: "2026-01-01", rate: "0.15" },
  ],
};

suite("PgRevenueSettingsRepository against real Postgres", () => {
  let pool: Pool;
  let lock: DatabaseTestLock;
  const repository = (): PgRevenueSettingsRepository => new PgRevenueSettingsRepository(pool);

  async function app(monetization: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', $2, $3) RETURNING id",
      [`${TAG}${randomUUID()}`, `${TAG}app`, monetization],
    );
    return result.rows[0]?.id ?? "";
  }

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM apps WHERE store_id LIKE $1", [`${TAG}%`]);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 2 });
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    await cleanup();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup();
    await lock.release();
    await pool.end();
  });

  it("tells an unknown App from one that runs on the defaults", async () => {
    const id = await app("iaa");

    await expect(repository().find(randomUUID())).resolves.toBeUndefined();
    await expect(repository().find(id)).resolves.toBeNull();
  });

  it("stores the settings and the fee schedule and reads back what was sent", async () => {
    const id = await app("hybrid");

    await expect(repository().save(id, SETTINGS)).resolves.toBe(true);
    await expect(repository().find(id)).resolves.toEqual(SETTINGS);
  });

  it("replaces the whole fee schedule", async () => {
    const id = await app("hybrid");
    await repository().save(id, SETTINGS);

    const fewer = { ...SETTINGS, iapVerified: false, fees: SETTINGS.fees.filter((fee) => fee.stream === "sub") };
    await repository().save(id, fewer);

    await expect(repository().find(id)).resolves.toEqual(fewer);
  });

  it("feeds the shares the analytics read: a sub App keeps its subscriptions net of fee and tax", async () => {
    const id = await app("sub");
    await repository().save(id, { ...SETTINGS, refundRate: "0" });

    const shares = await pool.query<{ valid_from: string; iap_share: string; sub_share: string }>(
      `SELECT s.valid_from::text AS valid_from, s.iap_share::text AS iap_share,
              round(s.sub_share, 6)::text AS sub_share
       FROM counted_revenue_shares s WHERE s.app_id = $1 ORDER BY s.valid_from`,
      [id],
    );

    // Before the first fee row the Android subscription default (15%) applies; IAP never counts for a sub App.
    expect(shares.rows.map((row) => [row.valid_from, row.iap_share, row.sub_share])).toEqual([
      ["-infinity", "0", "0.772727"],
      ["2026-01-01", "0", "0.772727"],
      ["2026-07-01", "0", "0.772727"],
    ]);
  });

  it("refuses an App that does not exist", async () => {
    await expect(repository().save(randomUUID(), SETTINGS)).resolves.toBe(false);
  });
});
