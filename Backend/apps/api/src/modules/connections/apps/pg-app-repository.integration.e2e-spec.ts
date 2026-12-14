import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgAppRepository } from "./pg-app-repository";
import { acquireDatabaseTestLock } from "../../iam/auth/testing/database-test-lock";
import { AppScope } from "../../iam/rbac/app-scope";

import type { AppWrite } from "./app.repository";
import type { DatabaseTestLock } from "../../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

if (!databaseUrl) console.warn("TEST_DATABASE_URL not set: apps repository integration skipped");

const TAG = "cat004-it-";

suite("PgAppRepository against real Postgres", () => {
  let pool: Pool;
  let lock: DatabaseTestLock;
  const repository = (): PgAppRepository => new PgAppRepository(pool);
  const storeId = (): string => `${TAG}${randomUUID()}`;
  const write = (overrides: Partial<AppWrite> = {}): AppWrite => ({
    storeId: storeId(),
    os: "android",
    name: `${TAG}app`,
    monetization: "iaa",
    cohortPrimaryAge: undefined,
    ...overrides,
  });

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM apps WHERE store_id LIKE $1", [`${TAG}%`]);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 2 });
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await lock.release();
    await pool.end();
  });

  it("creates an App with the default primary Cohort and refuses the same Store ID and OS twice", async () => {
    const input = write({ name: `${TAG}Drama` });

    const created = await repository().create(input);
    const again = await repository().create({ ...input, name: `${TAG}Other` });

    expect(created).toEqual({
      status: "saved",
      app: expect.objectContaining({
        storeId: input.storeId,
        name: `${TAG}Drama`,
        monetization: "iaa",
        cohortPrimaryAge: "d7",
        adjustAppToken: null,
      }) as unknown,
    });
    expect(again).toEqual({ status: "duplicate" });
  });

  it("sets the monetization of a discovered App and keeps its Cohort age when none is sent", async () => {
    const discovered = storeId();
    const inserted = await pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name, cohort_primary_age) VALUES ($1, 'ios', $1, 'd3') RETURNING id",
      [discovered],
    );
    const id = inserted.rows[0]?.id ?? "";

    const listed = await repository().list(AppScope.only([id]), 0, 10);
    const updated = await repository().update(
      id,
      write({ storeId: discovered, os: "ios", name: `${TAG}Drama iOS`, monetization: "sub" }),
    );

    expect(listed.map((app) => [app.id, app.monetization])).toEqual([[id, null]]);
    expect(updated).toEqual({
      status: "saved",
      app: expect.objectContaining({
        id,
        name: `${TAG}Drama iOS`,
        monetization: "sub",
        cohortPrimaryAge: "d3",
      }) as unknown,
    });
  });

  it("answers missing for an id that is not an App", async () => {
    expect(await repository().update(randomUUID(), write())).toEqual({ status: "missing" });
  });

  it("lists only the Apps of the scope, ordered by name, and pages with offset and limit", async () => {
    const zed = await repository().create(write({ name: `${TAG}zed` }));
    const abe = await repository().create(write({ name: `${TAG}abe` }));
    const ids = [zed, abe].map((result) => (result.status === "saved" ? result.app.id : ""));

    const all = await repository().list(AppScope.only(ids), 0, 10);
    const second = await repository().list(AppScope.only(ids), 1, 1);
    const none = await repository().list(AppScope.only([]), 0, 10);

    expect(all.map((app) => app.name)).toEqual([`${TAG}abe`, `${TAG}zed`]);
    expect(second.map((app) => app.name)).toEqual([`${TAG}zed`]);
    expect(none).toEqual([]);
  });
});
