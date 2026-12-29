import { Pool } from "pg";

import { SECRET_UNREADABLE } from "./credential-check-job";
import { PgCredentialCheckStore } from "./pg-credential-check-store";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) {
  console.warn("TEST_DATABASE_URL not set: PgCredentialCheckStore integration tests are skipped");
}

const AT = new Date("2026-12-29T03:00:00Z");
const LABEL = "credential-check-spec";

suite("PgCredentialCheckStore against Postgres", () => {
  let pool: Pool;
  let store: PgCredentialCheckStore;

  const clean = async (): Promise<void> => {
    await pool.query("DELETE FROM data_health_alerts WHERE kind = 'credential_error' AND ref ->> 'label' = $1", [
      LABEL,
    ]);
    await pool.query("DELETE FROM credentials WHERE meta ->> 'label' = $1", [LABEL]);
  };

  const insert = async (status = "active", meta = {}): Promise<string> => {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO credentials (platform_code, kind, secret_enc, status, meta)
       VALUES ('meta', 'system_user', 'v1:first', $1, $2) RETURNING id`,
      [status, { label: LABEL, ...meta }],
    );
    return result.rows[0]?.id ?? "";
  };

  const row = async (id: string) => {
    const result = await pool.query<{ status: string; meta: Record<string, unknown> }>(
      "SELECT status, meta FROM credentials WHERE id = $1",
      [id],
    );
    return result.rows[0];
  };

  const listed = async (id: string) => {
    const found = (await store.list()).find((credential) => credential.id === id);
    if (found === undefined) throw new Error(`credential ${id} is not listed`);
    return found;
  };

  const alerts = async (id: string) => {
    const result = await pool.query<{ ref: unknown; status: string }>(
      `SELECT ref, status FROM data_health_alerts
        WHERE kind = 'credential_error' AND ref ->> 'credential_id' = $1 ORDER BY created_at, status DESC`,
      [id],
    );
    return result.rows;
  };

  beforeAll(() => {
    pool = new Pool({ connectionString: url ?? "" });
    store = new PgCredentialCheckStore(pool, () => AT);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  it("marks and clears an unreadable secret and keeps the rest of meta", async () => {
    const id = await insert("active", { app_id: "123" });
    expect(await store.markUnreadable(await listed(id))).toBe(true);
    expect(await row(id)).toEqual({
      status: "error",
      meta: {
        label: LABEL,
        app_id: "123",
        last_error: { at: AT.toISOString(), code: SECRET_UNREADABLE },
        last_error_code: SECRET_UNREADABLE,
      },
    });

    expect(await store.clearUnreadable(await listed(id))).toBe(true);
    expect(await row(id)).toEqual({ status: "active", meta: { label: LABEL, app_id: "123" } });
  });

  it("does not list a credential that is turned off", async () => {
    const id = await insert("disabled");
    expect((await store.list()).map((credential) => credential.id)).not.toContain(id);
  });

  it("changes nothing once the secret was replaced or the credential turned off", async () => {
    const id = await insert();
    const before = await listed(id);
    await pool.query("UPDATE credentials SET secret_enc = 'v1:second' WHERE id = $1", [id]);
    expect(await store.markUnreadable(before)).toBe(false);
    const now = await listed(id);
    await pool.query("UPDATE credentials SET status = 'disabled' WHERE id = $1", [id]);
    expect(await store.markUnreadable(now)).toBe(false);
    expect(await store.clearUnreadable(now)).toBe(false);
    expect((await row(id))?.status).toBe("disabled");
  });

  it("does not clear an error with another code", async () => {
    const id = await insert("error", { last_error_code: "META_190" });
    expect(await store.clearUnreadable(await listed(id))).toBe(false);
  });

  it("keeps one open alert per credential in error and resolves it afterwards", async () => {
    const id = await insert("error", { last_error_code: "META_190" });
    await store.syncAlerts();
    await store.syncAlerts();
    const ref = { platform: "meta", credential_id: id, label: LABEL, code: "META_190" };
    expect(await alerts(id)).toEqual([{ ref, status: "open" }]);

    await pool.query("UPDATE credentials SET status = 'active' WHERE id = $1", [id]);
    await store.syncAlerts();
    expect(await alerts(id)).toEqual([{ ref, status: "resolved" }]);
  });

  it("replaces the alert when the reason changes", async () => {
    const id = await insert("error", { last_error_code: "META_190" });
    await store.syncAlerts();
    await pool.query(
      `UPDATE credentials SET meta = meta || '{"last_error_code": "SECRET_UNREADABLE"}'::jsonb WHERE id = $1`,
      [id],
    );
    await store.syncAlerts();
    expect((await alerts(id)).map(({ status }) => status).sort()).toEqual(["open", "resolved"]);
  });
});
