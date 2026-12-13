import { createAuditTestApp } from "./testing/audit-test-app";

import type { AuditTestApp } from "./testing/audit-test-app";

const MINUTE = 60_000;

interface Page {
  items: {
    id: string;
    actor_id: string | null;
    actor_email: string | null;
    permission: string;
    action: string;
    target_id: string | null;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    created_at: string;
  }[];
  next_cursor: string | null;
}

describe("audit log", () => {
  let t: AuditTestApp;
  let editor: Awaited<ReturnType<AuditTestApp["login"]>>;
  let reader: Awaited<ReturnType<AuditTestApp["login"]>>;
  let editorId: string;

  beforeEach(async () => {
    t = await createAuditTestApp();
    editorId = await t.addUser("editor@lutech.vn");
    await t.addUser("reader@lutech.vn", ["audit.view"]);
    editor = await t.login("editor@lutech.vn");
    reader = await t.login("reader@lutech.vn");
  });

  afterEach(async () => {
    await t.app.close();
  });

  async function readAudit(query = ""): Promise<Page> {
    const result = await t.call("GET", `/audit${query}`, { session: reader });
    expect(result.status).toBe(200);
    return result.body as Page;
  }

  describe("recording writes", () => {
    it("stores who, what and before/after for a credential edit with secrets replaced by ***", async () => {
      const update = await t.call("PUT", "/credentials/c1", {
        session: editor,
        payload: { label: "Meta prod", secret: { access_token: "EAAB-new" } },
      });
      expect(update.status).toBe(200);

      const page = await readAudit();
      expect(page.items).toHaveLength(1);
      const entry = page.items[0];
      expect(entry).toMatchObject({
        actor_id: editorId,
        actor_email: "editor@lutech.vn",
        permission: "connections.manage",
        action: "PUT /api/v1/credentials/{id}",
        target_id: "c1",
        before: { label: "Meta system user", secret: "***", status: "active" },
        after: { label: "Meta prod", secret: "***", status: "active" },
      });
      expect(entry?.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(entry?.created_at).toBe(t.clock.date().toISOString());
      expect(JSON.stringify(page)).not.toContain("EAAB");
    });

    it("falls back to the redacted request body as after when the handler gives no details", async () => {
      const created = await t.call("POST", "/credentials", {
        session: editor,
        payload: { label: "TikTok", client_secret: "shh", api_key: "k" },
      });
      expect(created.status).toBe(201);
      const [entry] = (await readAudit()).items;
      expect(entry).toMatchObject({
        action: "POST /api/v1/credentials",
        target_id: null,
        before: null,
        after: { label: "TikTok", client_secret: "***", api_key: "***" },
      });
    });

    it("records deletes", async () => {
      expect((await t.call("DELETE", "/credentials/c1", { session: editor })).status).toBe(200);
      const [entry] = (await readAudit()).items;
      expect(entry).toMatchObject({ action: "DELETE /api/v1/credentials/{id}", target_id: "c1", after: null });
    });

    it("does not record GET routes, including the audit read itself", async () => {
      expect((await t.call("GET", "/credentials/c1", { session: editor })).status).toBe(200);
      await readAudit();
      await readAudit();
      expect(t.audit.entries).toHaveLength(0);
    });

    it("does not record a write the handler rejected or the guard blocked", async () => {
      const missing = await t.call("PUT", "/credentials/nope", { session: editor, payload: { label: "x" } });
      const anonymous = await t.call("PUT", "/credentials/c1", { payload: { label: "x" } });
      expect(missing.status).toBe(404);
      expect(anonymous.status).toBe(403);
      expect(t.audit.entries).toHaveLength(0);
    });

    it("does not record the unauthenticated login request", async () => {
      await t.login("editor@lutech.vn");
      expect(t.audit.entries).toHaveLength(0);
    });

    it("still answers the write when the audit store is down", async () => {
      t.audit.failWrites = true;
      const update = await t.call("PUT", "/credentials/c1", { session: editor, payload: { label: "Meta prod" } });
      expect(update.status).toBe(200);
    });
  });

  describe("GET /audit", () => {
    beforeEach(async () => {
      await t.call("PUT", "/credentials/c1", { session: editor, payload: { label: "one" } });
      t.clock.advance(MINUTE);
      await t.call("POST", "/credentials", { session: editor, payload: { label: "two" } });
      t.clock.advance(MINUTE);
      await t.call("DELETE", "/credentials/c1", { session: reader });
    });

    it("requires a session", async () => {
      const result = await t.call("GET", "/audit");
      expect(result).toEqual({ status: 401, body: { code: "UNAUTHENTICATED" } });
    });

    it("requires the audit.view permission", async () => {
      const result = await t.call("GET", "/audit", { session: editor });
      expect(result.status).toBe(403);
      expect(result.body).toMatchObject({ code: "PERMISSION_DENIED" });
    });

    it("lists newest first", async () => {
      const page = await readAudit();
      expect(page.items.map((item) => item.action)).toEqual([
        "DELETE /api/v1/credentials/{id}",
        "POST /api/v1/credentials",
        "PUT /api/v1/credentials/{id}",
      ]);
      expect(page.next_cursor).toBeNull();
    });

    it("filters by user", async () => {
      const readerId = (await readAudit()).items[0]?.actor_id ?? "";
      const byReader = await readAudit(`?actor_id=${readerId}`);
      expect(byReader.items.map((item) => item.actor_email)).toEqual(["reader@lutech.vn"]);
      const byEditor = await readAudit(`?actor_id=${editorId}`);
      expect(byEditor.items).toHaveLength(2);
    });

    it("filters by feature using the permission catalog name or the route segment", async () => {
      expect((await readAudit("?feature=connections")).items).toHaveLength(3);
      expect((await readAudit("?feature=credentials")).items).toHaveLength(3);
      expect((await readAudit("?feature=users")).items).toHaveLength(0);
    });

    it("records hyphenated routes under their catalog feature and keeps non-id params as target", async () => {
      await t.call("PUT", "/fx-rates/2026-12-01", { session: editor, payload: { rate: 25_000 } });
      const result = await t.call("GET", "/audit?feature=fx-rates", { session: reader });
      expect(result.status).toBe(200);
      const items = (result.body as Page).items;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ action: "PUT /api/v1/fx-rates/{date}", target_id: "2026-12-01" });
      expect((await readAudit("?feature=fx")).items).toHaveLength(1);
    });

    it("rejects a range whose from is after to", async () => {
      const result = await t.call("GET", "/audit?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z", {
        session: reader,
      });
      expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field: "to" } } });
    });

    it("filters by time range", async () => {
      const start = t.clock.date().getTime();
      const from = new Date(start - MINUTE).toISOString();
      const to = new Date(start - MINUTE).toISOString();
      expect((await readAudit(`?from=${from}`)).items).toHaveLength(2);
      expect((await readAudit(`?to=${to}`)).items).toHaveLength(2);
      expect((await readAudit(`?from=${from}&to=${to}`)).items).toHaveLength(1);
    });

    it("pages with an opaque cursor", async () => {
      const first = await readAudit("?limit=2");
      expect(first.items).toHaveLength(2);
      expect(first.next_cursor).not.toBeNull();
      const second = await readAudit(`?limit=2&cursor=${first.next_cursor ?? ""}`);
      expect(second.items.map((item) => item.action)).toEqual(["PUT /api/v1/credentials/{id}"]);
      expect(second.next_cursor).toBeNull();
    });

    it("rejects malformed filters with VALIDATION_FAILED", async () => {
      const cases: [string, string][] = [
        ["?actor_id=nope", "actor_id"],
        ["?from=yesterday", "from"],
        ["?limit=0", "limit"],
        ["?limit=201", "limit"],
        ["?cursor=!!", "cursor"],
        ["?feature=a/b", "feature"],
      ];
      for (const [query, field] of cases) {
        const result = await t.call("GET", `/audit${query}`, { session: reader });
        expect(result).toEqual({ status: 400, body: { code: "VALIDATION_FAILED", params: { field } } });
      }
    });
  });
});
