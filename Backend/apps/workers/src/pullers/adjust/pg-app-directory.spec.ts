import { PgAdjustAppDirectory } from "./pg-app-directory";
import { ANDROID_APP_ID, ANDROID_TOKEN, IOS_APP_ID, IOS_TOKEN } from "./testing/fixtures";

import type { Pool } from "pg";

function poolReturning(rows: unknown[]): { pool: Pick<Pool, "query">; sql: () => string } {
  const query = jest.fn(() => Promise.resolve({ rows }));
  return {
    pool: { query } as unknown as Pick<Pool, "query">,
    sql: () => String((query.mock.calls as unknown[][])[0]?.[0]),
  };
}

describe("PgAdjustAppDirectory", () => {
  it("lists every app that has an Adjust app token, with its OS", async () => {
    const { pool, sql } = poolReturning([
      { app_id: ANDROID_APP_ID, app_token: ANDROID_TOKEN, os: "android" },
      { app_id: IOS_APP_ID, app_token: IOS_TOKEN, os: "ios" },
    ]);
    expect(await new PgAdjustAppDirectory(pool).trackedApps()).toEqual([
      { appId: ANDROID_APP_ID, appToken: ANDROID_TOKEN, os: "android" },
      { appId: IOS_APP_ID, appToken: IOS_TOKEN, os: "ios" },
    ]);
    expect(sql()).toMatch(/FROM adjust_app_map/);
    expect(sql()).toMatch(/JOIN apps/);
  });

  it("returns an empty list when no app is mapped", async () => {
    expect(await new PgAdjustAppDirectory(poolReturning([]).pool).trackedApps()).toEqual([]);
  });
});
