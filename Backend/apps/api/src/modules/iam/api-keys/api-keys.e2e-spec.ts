import { createHash } from "node:crypto";

import { createAdminTestApp } from "../admin/testing/admin-test-app";

import type { AdminTestApp } from "../admin/testing/admin-test-app";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OPERATOR = "00000000-0000-4000-8000-000000000004";
const MISSING = "00000000-0000-4000-8000-0000000000ff";

interface KeyBody {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  secret?: string;
}

describe("Cost Export API keys", () => {
  let t: AdminTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createAdminTestApp();
    admin = await t.signIn(ADMIN, "admin");
    await t.signIn(OPERATOR, "operator");
    await t.stepUp(admin);
  });

  afterEach(async () => {
    await t.app.close();
  });

  async function create(name = "Finance cost sync"): Promise<KeyBody> {
    const result = await t.send("POST", "/api-keys", admin, { name, scopes: ["export_cost"] });
    expect(result.status).toBe(201);
    return result.body as KeyBody;
  }

  it("refuses to create or revoke without step-up", async () => {
    const fresh = await t.signIn("00000000-0000-4000-8000-000000000009", "admin");
    expect(await t.send("POST", "/api-keys", fresh, { name: "k", scopes: ["export_cost"] })).toEqual({
      status: 401,
      body: { code: "STEP_UP_REQUIRED" },
    });
    const key = await create();
    expect(await t.send("DELETE", `/api-keys/${key.id}`, fresh)).toEqual({
      status: 401,
      body: { code: "STEP_UP_REQUIRED" },
    });
    expect(t.keys.keys.get(key.id)?.revokedAt).toBeNull();
  });

  it("shows the plain key once in the create response and never again", async () => {
    const created = await create();
    expect(created.secret).toMatch(/^aik_[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({
      name: "Finance cost sync",
      scopes: ["export_cost"],
      revoked_at: null,
      last_used_at: null,
    });
    expect(created.secret?.startsWith(`${created.prefix}.`)).toBe(true);

    const listed = await t.send("GET", "/api-keys", admin);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).not.toContain(created.secret ?? "unreachable");
    expect((listed.body as { items: KeyBody[] }).items[0]).not.toHaveProperty("secret");
  });

  it("stores only the SHA-256 hash and the prefix, and writes no plain key to the audit log", async () => {
    const created = await create();
    const secret = created.secret ?? "";
    const stored = t.keys.keys.get(created.id);
    expect(stored?.keyHash).toBe(createHash("sha256").update(secret).digest("hex"));
    expect(stored?.prefix).toBe(created.prefix);
    expect(stored?.createdBy).toBe(ADMIN);
    expect(JSON.stringify([...t.keys.keys.values()])).not.toContain(secret);
    expect(JSON.stringify(t.audit.entries)).not.toContain(secret);
    expect(t.audit.entries[0]).toMatchObject({
      action: "POST /api/v1/api-keys",
      entityType: "export_keys",
      entityId: created.id,
      permission: "export_keys.manage",
      after: { name: "Finance cost sync", prefix: created.prefix, scopes: ["export_cost"] },
    });
  });

  it("issues a different key every time", async () => {
    const [first, second] = [await create("one"), await create("two")];
    expect(first.secret).not.toBe(second.secret);
    expect(t.keys.keys.get(first.id)?.keyHash).not.toBe(t.keys.keys.get(second.id)?.keyHash);
  });

  it("revokes a key, keeps it listed with revoked_at and treats a second revoke as done", async () => {
    const created = await create();
    expect(await t.send("DELETE", `/api-keys/${created.id}`, admin)).toEqual({ status: 204, body: null });
    const revokedAt = t.keys.keys.get(created.id)?.revokedAt;
    expect(revokedAt).toBeInstanceOf(Date);
    const listed = (await t.send("GET", "/api-keys", admin)).body as { items: KeyBody[] };
    expect(listed.items[0]?.revoked_at).toBe(revokedAt?.toISOString());
    expect((await t.send("DELETE", `/api-keys/${created.id}`, admin)).status).toBe(204);
    expect(t.keys.keys.get(created.id)?.revokedAt).toBe(revokedAt);
    expect(t.audit.entries[1]).toMatchObject({
      action: "DELETE /api/v1/api-keys/{id}",
      entityId: created.id,
      before: { revoked_at: null },
    });
  });

  it("answers 404 API_KEY_NOT_FOUND for an unknown key and 400 for a malformed id", async () => {
    expect(await t.send("DELETE", `/api-keys/${MISSING}`, admin)).toEqual({
      status: 404,
      body: { code: "API_KEY_NOT_FOUND" },
    });
    expect((await t.send("DELETE", "/api-keys/nope", admin)).status).toBe(400);
  });

  it.each([
    ["an unknown scope", { name: "k", scopes: ["export_all"] }, "scopes.0"],
    ["no scope", { name: "k", scopes: [] }, "scopes"],
    ["a blank name", { name: " ", scopes: ["export_cost"] }, "name"],
  ])("rejects %s with 400 VALIDATION_FAILED", async (_label, payload, field) => {
    expect(await t.send("POST", "/api-keys", admin, payload)).toEqual({
      status: 400,
      body: { code: "VALIDATION_FAILED", params: { field } },
    });
  });

  it("needs export_keys.manage for every route", async () => {
    const operator = await t.signIn("00000000-0000-4000-8000-000000000005", "operator");
    await t.stepUp(operator);
    expect((await t.send("GET", "/api-keys", operator)).status).toBe(403);
    expect((await t.send("POST", "/api-keys", operator, { name: "k", scopes: ["export_cost"] })).status).toBe(403);
    expect((await t.send("DELETE", `/api-keys/${MISSING}`, operator)).status).toBe(403);
  });
});
