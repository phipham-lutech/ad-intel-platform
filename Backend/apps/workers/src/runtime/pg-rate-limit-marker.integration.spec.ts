import { PgRateLimitMarker } from "./pg-rate-limit-marker";
import { connectTestPool, describePostgres, PostgresFixtures } from "../scheduler/testing/postgres-test-kit";

import type { SeededAccount } from "../scheduler/testing/postgres-test-kit";
import type { Pool } from "pg";

const DAY_MS = 86_400_000;
const reportingDate = (daysAgo: number): string =>
  new Date(Date.now() + 7 * 3_600_000 - daysAgo * DAY_MS).toISOString().slice(0, 10);

describePostgres("PgRateLimitMarker on Postgres (needs TEST_DATABASE_URL with every migration applied)", () => {
  let pool: Pool;
  let fixtures: PostgresFixtures;
  let marker: PgRateLimitMarker;

  beforeAll(async () => {
    pool = connectTestPool();
    fixtures = new PostgresFixtures(pool);
    marker = new PgRateLimitMarker(pool, (message, error) => {
      throw new Error(message, { cause: error });
    });
    await fixtures.exclusive();
  }, 130_000);

  afterAll(async () => {
    await fixtures.cleanup();
    await pool.end();
  });

  const putOff = (account: SeededAccount, daysAgo: number, until: Date): Promise<void> =>
    marker.putOff({
      platform: account.platform,
      accountId: account.externalId,
      date: reportingDate(daysAgo),
      kind: "delivery",
      until,
    });

  const storedUntil = async (account: SeededAccount): Promise<Date | null | undefined> => {
    const result = await pool.query<{ rate_limited_until: Date | null }>(
      "SELECT rate_limited_until FROM ad_accounts WHERE id = $1",
      [account.id],
    );
    return result.rows[0]?.rate_limited_until;
  };

  it("keeps the latest wait of the account and leaves the other accounts alone", async () => {
    const limited = await fixtures.account("meta");
    const other = await fixtures.account("meta");
    const later = new Date(Date.now() + 600_000);

    await putOff(limited, 1, later);
    await putOff(limited, 0, new Date(later.getTime() - 300_000));

    expect(await storedUntil(limited)).toEqual(later);
    expect(await storedUntil(other)).toBeNull();
  });

  it("ignores a pull of an older day", async () => {
    const account = await fixtures.account("meta");
    await putOff(account, 3, new Date(Date.now() + 600_000));
    expect(await storedUntil(account)).toBeNull();
  });
});
