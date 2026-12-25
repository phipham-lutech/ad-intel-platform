import { createHash } from "node:crypto";

import { createIntegrationHarness } from "../admin/testing/integration-harness";
import { DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";

import type { IntegrationHarness, Session } from "../admin/testing/integration-harness";

const PREFIX = "iam005-key-";
const databaseConfigured = Boolean(process.env.TEST_DATABASE_URL && process.env.TEST_REDIS_URL);
const suite = databaseConfigured ? describe : describe.skip;

if (!databaseConfigured) console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: api key integration test skipped");

suite("API keys against real Postgres and Redis", () => {
  let h: IntegrationHarness;
  let admin: Session;
  let adminId: string;

  beforeAll(async () => {
    const harness = await createIntegrationHarness(PREFIX);
    if (harness === null) throw new Error("integration environment missing");
    h = harness;
    adminId = await h.addUser("admin", "admin");
    admin = await h.login("admin");
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await h.close();
  });

  it("answers 401 STEP_UP_REQUIRED before step-up and creates nothing", async () => {
    const result = await h.call("POST", "/api-keys", admin, { name: `${PREFIX}none`, scopes: ["export_cost"] });
    expect(result).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    const rows = await h.pool.query("SELECT 1 FROM api_keys WHERE name = $1", [`${PREFIX}none`]);
    expect(rows.rowCount).toBe(0);
  });

  it("stores only the hash: the plain key appears in the create response and in no database column", async () => {
    await h.stepUp(admin);
    const created = await h.call("POST", "/api-keys", admin, { name: `${PREFIX}cost`, scopes: ["export_cost"] });
    expect(created.status).toBe(201);
    const body = created.body as { id: string; prefix: string; secret: string; scopes: string[] };
    expect(body.secret).toMatch(/^aik_[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/);
    expect(body.scopes).toEqual(["export_cost"]);

    const row = (await h.pool.query<Record<string, unknown>>("SELECT * FROM api_keys WHERE id = $1", [body.id]))
      .rows[0];
    expect(row).toMatchObject({
      name: `${PREFIX}cost`,
      key_prefix: body.prefix,
      key_hash: createHash("sha256").update(body.secret).digest("hex"),
      all_apps: true,
      status: "active",
      created_by: adminId,
      revoked_at: null,
    });
    expect(JSON.stringify(row)).not.toContain(body.secret);
    expect(JSON.stringify(row)).not.toContain(body.secret.split(".")[1] ?? "unreachable");

    const listed = await h.call("GET", "/api-keys", admin);
    expect(JSON.stringify(listed.body)).not.toContain(body.secret);
    expect(JSON.stringify(h.audit.entries)).not.toContain(body.secret);
  });

  it("revokes a key: status revoked with a timestamp, still listed, second revoke is a no-op", async () => {
    const created = await h.call("POST", "/api-keys", admin, { name: `${PREFIX}revoke`, scopes: ["export_cost"] });
    const id = (created.body as { id: string }).id;
    expect((await h.call("DELETE", `/api-keys/${id}`, admin)).status).toBe(204);
    const first = (
      await h.pool.query<{ status: string; revoked_at: Date }>(
        "SELECT status, revoked_at FROM api_keys WHERE id = $1",
        [id],
      )
    ).rows[0];
    expect(first?.status).toBe("revoked");
    expect(first?.revoked_at).toBeInstanceOf(Date);
    expect((await h.call("DELETE", `/api-keys/${id}`, admin)).status).toBe(204);
    const second = (await h.pool.query<{ revoked_at: Date }>("SELECT revoked_at FROM api_keys WHERE id = $1", [id]))
      .rows[0];
    expect(second?.revoked_at).toEqual(first?.revoked_at);
    const listed = (await h.call("GET", "/api-keys", admin)).body as {
      items: { id: string; revoked_at: string | null }[];
    };
    expect(listed.items.find((key) => key.id === id)?.revoked_at).toBe(first?.revoked_at.toISOString());
    expect((await h.call("DELETE", "/api-keys/00000000-0000-4000-8000-0000000000ff", admin)).status).toBe(404);
  });
});
