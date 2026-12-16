import { PgAdjustCountryCoverage } from "./pg-country-coverage";
import { ANDROID_TOKEN, IOS_TOKEN } from "./testing/fixtures";

import type { Pool } from "pg";

describe("PgAdjustCountryCoverage", () => {
  it("asks for the tokens with a day of the range that has no ok cohort_country watermark", async () => {
    const query = jest.fn(() => Promise.resolve({ rows: [{ token: IOS_TOKEN }] }));
    const coverage = new PgAdjustCountryCoverage({ query } as unknown as Pick<Pool, "query">);

    const missing = await coverage.uncovered([ANDROID_TOKEN, IOS_TOKEN], { from: "2026-09-14", to: "2026-10-13" });

    expect(missing).toEqual([IOS_TOKEN]);
    const [sql, params] = (query.mock.calls as unknown[][])[0] ?? [];
    expect(String(sql)).toMatch(/kind = 'cohort_country'/);
    expect(String(sql)).toMatch(/count\(DISTINCT w\.reporting_date\)/);
    expect(params).toEqual([[ANDROID_TOKEN, IOS_TOKEN], "2026-09-14", "2026-10-13"]);
  });

  it("does not query for no app", async () => {
    const query = jest.fn();
    const coverage = new PgAdjustCountryCoverage({ query });
    expect(
      await coverage.uncovered([], {
        from: "2026-09-14",
        to: "2026-10-13",
      }),
    ).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
