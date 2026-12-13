import { Pool } from "pg";

import { PgAuditRepository } from "./pg-audit-repository";
import { createAdminUser } from "../auth/cli/admin-provisioner";
import { FAST_SCRYPT } from "../auth/testing/test-app";

import type { AuditWrite } from "./audit.types";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgAuditRepository integration tests are skipped");

const PREFIX = "iam004-audit-";
const ENTITY = "iam004_credentials";

function write(overrides: Partial<AuditWrite> = {}): AuditWrite {
  return {
    actorUserId: null,
    actorLabel: null,
    action: "PUT /api/v1/credentials/{id}",
    entityType: ENTITY,
    entityId: "c1",
    permission: "connections.manage",
    before: { secret: "***" },
    after: { secret: "***", label: "x" },
    ip: "127.0.0.1",
    requestId: "req-1",
    ...overrides,
  };
}

suite("PgAuditRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgAuditRepository;
  let actorId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    repo = new PgAuditRepository(pool);
    const created = await createAdminUser(
      pool,
      { email: `${PREFIX}actor@lutech.vn`, displayName: "Audit Actor", password: "a long enough password" },
      FAST_SCRYPT,
    );
    if (created.status !== "created") throw new Error("test user already exists, clean the database");
    actorId = created.userId;
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${PREFIX}%`]).catch(() => undefined);
    await pool.end();
  });

  it("appends a row and lists it with actor email, public id and json bodies", async () => {
    await repo.append(write({ actorUserId: actorId }));
    const rows = await repo.list({ feature: ENTITY, limit: 10 });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const row = rows[0];
    expect(row).toMatchObject({
      actorId,
      actorEmail: `${PREFIX}actor@lutech.vn`,
      permission: "connections.manage",
      action: "PUT /api/v1/credentials/{id}",
      entityId: "c1",
      before: { secret: "***" },
      after: { secret: "***", label: "x" },
    });
    expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row?.occurredAt).toBeInstanceOf(Date);
  });

  it("stores null before and after as SQL NULL and tolerates a missing actor", async () => {
    await repo.append(write({ entityType: `${ENTITY}_nulls`, before: null, after: null, permission: null }));
    const [row] = await repo.list({ feature: `${ENTITY}_nulls`, limit: 1 });
    expect(row).toMatchObject({ actorId: null, actorEmail: null, permission: null, before: null, after: null });
  });

  it("filters by actor and feature, pages newest first by key and filters by time", async () => {
    const feature = `${ENTITY}_paging`;
    for (let index = 0; index < 5; index += 1) {
      await repo.append(write({ entityType: feature, actorUserId: actorId, entityId: `e${String(index)}` }));
    }
    const first = await repo.list({ feature, actorId, limit: 3 });
    expect(first.map((row) => row.entityId)).toEqual(["e4", "e3", "e2"]);
    const olderThanKey = first[2]?.pagingKey;
    const rest = await repo.list({ feature, actorId, limit: 10, ...(olderThanKey ? { olderThanKey } : {}) });
    expect(rest.map((row) => row.entityId)).toEqual(["e1", "e0"]);

    const future = new Date(Date.now() + 3_600_000);
    expect(await repo.list({ feature, from: future, limit: 10 })).toHaveLength(0);
    expect(await repo.list({ feature, to: future, limit: 10 })).toHaveLength(5);
    expect(await repo.list({ feature, actorId: "00000000-0000-4000-8000-00000000dead", limit: 10 })).toHaveLength(0);
  });

  it("stays append only", async () => {
    await expect(pool.query("UPDATE audit_log SET action = 'tamper' WHERE entity_type = $1", [ENTITY])).rejects.toThrow(
      /append only/,
    );
  });
});
