import { CredentialRejectedError, PlatformUnavailableError } from "../connections.errors";
import { createConnectionsTestApp } from "../testing/connections-test-app";
import { account } from "../testing/scripted-connectors";

import type { ConnectionsTestApp } from "../testing/connections-test-app";

const META_BODY = {
  provider: "meta",
  kind: "system_user_token",
  label: "Meta system user",
  secret: { access_token: "EAAB-super-secret-token", app_id: "1234", app_secret: "app-secret-value" },
};
const VIEW_KEYS = [
  "created_at",
  "id",
  "kind",
  "label",
  "last_error_at",
  "last_error_code",
  "provider",
  "rotated_at",
  "status",
];

const UNKNOWN_ID = "3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21";

describe("credentials", () => {
  let t: ConnectionsTestApp;
  let admin: Record<string, string>;

  beforeEach(async () => {
    t = await createConnectionsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin" });
    await t.stepUp(admin);
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("validates with the platform, stores the secret encrypted and returns no secret field", async () => {
    t.connectors.meta.script = { accounts: [account("act_1", "LT Games 01")] };

    const response = await t.request("POST", "/credentials", { headers: admin, payload: META_BODY });

    expect(response.status).toBe(201);
    const body = response.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(VIEW_KEYS);
    expect(body).toMatchObject({ provider: "meta", kind: "system_user_token", label: "Meta system user" });
    expect(body).toMatchObject({ status: "active", last_error_code: null, rotated_at: null });
    const serialized = JSON.stringify(response.body);
    for (const secret of ["EAAB-super-secret-token", "app-secret-value", "secret_enc", "secret"]) {
      expect(serialized).not.toContain(secret);
    }

    const stored = [...t.store.credentials.values()][0];
    expect(stored?.secretEnc.startsWith("v1:")).toBe(true);
    expect(stored?.secretEnc).not.toContain("EAAB-super-secret-token");
    expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? ""))).toEqual(META_BODY.secret);
  });

  it("never returns secret_enc from list either", async () => {
    t.connectors.meta.script = { accounts: [] };
    await t.request("POST", "/credentials", { headers: admin, payload: META_BODY });

    const list = await t.request("GET", "/credentials", { headers: admin });

    expect(list.status).toBe(200);
    const items = (list.body as { items: Record<string, unknown>[] }).items;
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(VIEW_KEYS);
    expect(JSON.stringify(list.body)).not.toMatch(/secret|EAAB/);
  });

  it("answers 422 CREDENTIAL_INVALID with the platform error code and stores nothing", async () => {
    t.connectors.meta.script = { fail: new CredentialRejectedError("meta", "META_190") };

    const response = await t.request("POST", "/credentials", { headers: admin, payload: META_BODY });

    expect(response).toEqual({
      status: 422,
      body: { code: "CREDENTIAL_INVALID", params: { platform: "meta", platform_error_code: "META_190" } },
    });
    expect(t.store.credentials.size).toBe(0);
    expect(t.store.accounts.size).toBe(0);
  });

  it("answers 502 PLATFORM_UNAVAILABLE and stores nothing when the platform cannot answer", async () => {
    t.connectors.google.script = { fail: new PlatformUnavailableError("google") };

    const response = await t.request("POST", "/credentials", {
      headers: admin,
      payload: {
        provider: "google",
        kind: "service_account",
        label: "MCC",
        secret: { service_account_json: "{}", login_customer_id: "1234567890" },
      },
    });

    expect(response).toEqual({ status: 502, body: { code: "PLATFORM_UNAVAILABLE", params: { platform: "google" } } });
    expect(t.store.credentials.size).toBe(0);
  });

  it("rejects a body with a missing, unknown or misplaced secret field before calling the platform", async () => {
    const send = (payload: unknown) => t.request("POST", "/credentials", { headers: admin, payload });
    const secret = META_BODY.secret;

    expect((await send({ ...META_BODY, secret: { ...secret, app_secret: "" } })).body).toEqual({
      code: "VALIDATION_FAILED",
      params: { field: "secret.app_secret" },
    });
    expect((await send({ ...META_BODY, secret: { ...secret, extra: "x" } })).body).toEqual({
      code: "VALIDATION_FAILED",
      params: { field: "secret.extra" },
    });
    expect((await send({ ...META_BODY, kind: "oauth" })).body).toEqual({
      code: "VALIDATION_FAILED",
      params: { field: "kind" },
    });
    expect((await send({ ...META_BODY, provider: "bing" })).status).toBe(400);
    expect(t.connectors.meta.seen).toHaveLength(0);
  });

  it("accepts a TikTok access token kind and refuses the auth code field on it", async () => {
    const tiktok = { provider: "tiktok", kind: "access_token", label: "TikTok" };
    const secret = { app_id: "77", app_secret: "s", access_token: "long-lived" };

    const created = await t.request("POST", "/credentials", { headers: admin, payload: { ...tiktok, secret } });
    const mixed = await t.request("POST", "/credentials", {
      headers: admin,
      payload: { ...tiktok, secret: { ...secret, auth_code: "c" } },
    });

    expect(created.status).toBe(201);
    expect(t.connectors.tiktok.seen[0]?.kind).toBe("access_token");
    expect(mixed.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "secret.auth_code" } });
  });

  it("requires step-up and connections.manage for every write", async () => {
    const viewer = await t.addUser("viewer", { roleCode: "viewer" });
    const fresh = await t.addUser("fresh", { roleCode: "admin" });

    const noStepUp = await t.request("POST", "/credentials", { headers: fresh, payload: META_BODY });
    const forbidden = await t.request("POST", "/credentials", { headers: viewer, payload: META_BODY });
    const replaceNoStepUp = await t.request("PUT", `/credentials/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21`, {
      headers: fresh,
      payload: META_BODY,
    });

    expect(noStepUp).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    expect(replaceNoStepUp.body).toEqual({ code: "STEP_UP_REQUIRED" });
    expect(forbidden).toEqual({
      status: 403,
      body: { code: "PERMISSION_DENIED", params: { permissions: ["connections.manage"] } },
    });
    expect(t.store.credentials.size).toBe(0);
  });

  it("answers 503 on a write when no encryption key is configured", async () => {
    const bare = await createConnectionsTestApp({ withCipher: false });
    const headers = await bare.addUser("admin", { roleCode: "admin" });
    await bare.stepUp(headers);

    const response = await bare.request("POST", "/credentials", { headers, payload: META_BODY });
    await bare.app.close();

    expect(response).toEqual({ status: 503, body: { code: "CREDENTIAL_STORE_UNAVAILABLE" } });
  });

  it("masks the secret in the audit record of the write", async () => {
    t.connectors.meta.script = { accounts: [] };
    await t.request("POST", "/credentials", { headers: admin, payload: META_BODY });

    const entry = t.audit.entries.find((candidate) => candidate.action === "POST /api/v1/credentials");
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toMatch(/EAAB|app-secret-value/);
  });

  async function connect(): Promise<string> {
    t.connectors.meta.script = { accounts: [account("act_1")] };
    const created = await t.request("POST", "/credentials", { headers: admin, payload: META_BODY });
    return (created.body as { id: string }).id;
  }

  describe("turn off and on", () => {
    it("keeps the secret while off and forgets the last error once on again", async () => {
      const id = await connect();
      const secretEnc = t.store.credentials.get(id)?.secretEnc;

      const off = await t.request("PATCH", `/credentials/${id}`, { headers: admin, payload: { status: "disabled" } });
      expect(off).toMatchObject({ status: 200, body: { id, status: "disabled" } });
      expect(Object.keys(off.body as object).sort()).toEqual(VIEW_KEYS);
      expect(t.store.credentials.get(id)?.secretEnc).toBe(secretEnc);

      const stored = t.store.credentials.get(id);
      const lastErrorAt = new Date("2026-12-28T03:00:00.000Z");
      if (stored) t.store.credentials.set(id, { ...stored, status: "error", lastErrorCode: "META_190", lastErrorAt });
      const list = await t.request("GET", "/credentials", { headers: admin });
      expect(list.body).toMatchObject({
        items: [{ status: "error", last_error_code: "META_190", last_error_at: "2026-12-28T03:00:00.000Z" }],
      });
      const on = await t.request("PATCH", `/credentials/${id}`, { headers: admin, payload: { status: "active" } });
      expect(on.body).toMatchObject({ status: "active", last_error_code: null, last_error_at: null });
    });

    it("refuses to turn on a credential whose stored secret cannot be decrypted, and leaves it as it was", async () => {
      const id = await connect();
      const stored = t.store.credentials.get(id);
      const broken = { status: "error", lastErrorCode: "SECRET_UNREADABLE", secretEnc: "v1:bm90:dGhl:a2V5" } as const;
      if (stored) t.store.credentials.set(id, { ...stored, ...broken });

      const on = await t.request("PATCH", `/credentials/${id}`, { headers: admin, payload: { status: "active" } });

      expect(on).toEqual({
        status: 422,
        body: {
          code: "CREDENTIAL_INVALID",
          params: { platform: "meta", platform_error_code: "SECRET_UNREADABLE" },
        },
      });
      expect(t.store.credentials.get(id)).toMatchObject(broken);
      const off = await t.request("PATCH", `/credentials/${id}`, { headers: admin, payload: { status: "disabled" } });
      expect(off.status).toBe(200);
    });

    it("needs no step-up, but needs connections.manage and a settable status", async () => {
      const id = await connect();
      const fresh = await t.addUser("fresh", { roleCode: "admin" });
      const viewer = await t.addUser("viewer", { roleCode: "viewer" });
      const patch = (headers: Record<string, string>, status: string, target = id) =>
        t.request("PATCH", `/credentials/${target}`, { headers, payload: { status } });

      expect((await patch(viewer, "disabled")).status).toBe(403);
      expect((await patch(admin, "error")).body).toEqual({ code: "VALIDATION_FAILED", params: { field: "status" } });
      expect((await patch(admin, "disabled", UNKNOWN_ID)).body).toEqual({ code: "CREDENTIAL_NOT_FOUND" });
      expect((await patch(fresh, "disabled")).status).toBe(200);
    });
  });

  describe("delete", () => {
    it("detaches the Ad Accounts, keeps their tracking and hands them to the next credential", async () => {
      const id = await connect();
      const [owned] = [...t.store.accounts.values()];
      if (owned) t.store.accounts.set(owned.id, { ...owned, isTracked: true });

      const removed = await t.request("DELETE", `/credentials/${id}`, { headers: admin });

      expect(removed.status).toBe(204);
      expect(t.store.credentials.size).toBe(0);
      expect([...t.store.accounts.values()]).toEqual([{ ...owned, isTracked: true, credentialId: null }]);
      expect(t.audit.entries.find((entry) => entry.action.startsWith("DELETE "))).toMatchObject({
        entityId: id,
        before: { label: "Meta system user" },
        after: null,
      });

      const next = await connect();
      expect(t.store.accounts.get(owned?.id ?? "")).toMatchObject({ isTracked: true, credentialId: next });
    });

    it("needs step-up and answers 404 for an unknown credential", async () => {
      const id = await connect();
      const fresh = await t.addUser("fresh", { roleCode: "admin" });

      const noStepUp = await t.request("DELETE", `/credentials/${id}`, { headers: fresh });
      const unknown = await t.request("DELETE", `/credentials/${UNKNOWN_ID}`, { headers: admin });

      expect(noStepUp).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
      expect(unknown).toEqual({ status: 404, body: { code: "CREDENTIAL_NOT_FOUND" } });
      expect(t.store.credentials.has(id)).toBe(true);
    });
  });

  describe("replace", () => {
    it("keeps the credential id and every Ad Account row, history included", async () => {
      t.connectors.meta.script = { accounts: [account("act_1", "Old name"), account("act_2")] };
      const created = (await t.request("POST", "/credentials", { headers: admin, payload: META_BODY })).body as {
        id: string;
      };
      const first = [...t.store.accounts.values()].find((row) => row.externalId === "act_1");
      await t.request("PATCH", `/ad-accounts/${first?.id ?? ""}`, { headers: admin, payload: { is_tracked: true } });
      t.clock.current = new Date("2026-12-20T08:00:00.000Z");

      t.connectors.meta.script = { accounts: [account("act_1", "New name"), account("act_3")] };
      const replaced = await t.request("PUT", `/credentials/${created.id}`, {
        headers: admin,
        payload: { ...META_BODY, secret: { ...META_BODY.secret, access_token: "EAAB-rotated" } },
      });

      expect(replaced.status).toBe(200);
      expect(replaced.body).toMatchObject({ id: created.id, status: "active", rotated_at: "2026-12-20T08:00:00.000Z" });
      expect(t.store.credentials.size).toBe(1);
      const byExternalId = new Map([...t.store.accounts.values()].map((row) => [row.externalId, row]));
      expect([...byExternalId.keys()].sort()).toEqual(["act_1", "act_2", "act_3"]);
      expect(byExternalId.get("act_1")).toMatchObject({ id: first?.id, name: "New name", isTracked: true });
      expect(byExternalId.get("act_2")?.credentialId).toBe(created.id);
      const stored = t.store.credentials.get(created.id);
      expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? "")) as Record<string, string>).toMatchObject({
        access_token: "EAAB-rotated",
      });
    });

    it("rechecks every account on rotation: inactive, active again, NOT_LISTED when the key lost one", async () => {
      t.connectors.meta.script = { accounts: [account("act_1"), account("act_2"), account("act_3")] };
      const created = (await t.request("POST", "/credentials", { headers: admin, payload: META_BODY })).body as {
        id: string;
      };
      const statusOf = (externalId: string): unknown => {
        const row = [...t.store.accounts.values()].find((found) => found.externalId === externalId);
        return [row?.platformStatus, row?.platformStatusReason];
      };
      expect(statusOf("act_1")).toEqual(["unknown", null]);

      t.connectors.meta.script = {
        accounts: [
          { ...account("act_1"), status: "inactive", statusReason: "META_ACCOUNT_STATUS_2" },
          { ...account("act_2"), status: "active" },
        ],
      };
      await t.request("PUT", `/credentials/${created.id}`, { headers: admin, payload: META_BODY });

      expect(statusOf("act_1")).toEqual(["inactive", "META_ACCOUNT_STATUS_2"]);
      expect(statusOf("act_2")).toEqual(["active", null]);
      expect(statusOf("act_3")).toEqual(["inactive", "NOT_LISTED"]);

      t.connectors.meta.script = {
        accounts: [
          { ...account("act_1"), status: "active" },
          { ...account("act_2"), status: "active" },
          { ...account("act_3"), status: "active" },
        ],
      };
      await t.request("PUT", `/credentials/${created.id}`, { headers: admin, payload: META_BODY });

      expect(statusOf("act_1")).toEqual(["active", null]);
      expect(statusOf("act_3")).toEqual(["active", null]);
    });

    it("leaves the old secret in place when the new one is rejected", async () => {
      t.connectors.meta.script = { accounts: [account("act_1")] };
      const created = (await t.request("POST", "/credentials", { headers: admin, payload: META_BODY })).body as {
        id: string;
      };
      const before = t.store.credentials.get(created.id)?.secretEnc;

      t.connectors.meta.script = { fail: new CredentialRejectedError("meta", "META_190") };
      const replaced = await t.request("PUT", `/credentials/${created.id}`, { headers: admin, payload: META_BODY });

      expect(replaced.status).toBe(422);
      expect(t.store.credentials.get(created.id)?.secretEnc).toBe(before);
      expect(t.store.accounts.size).toBe(1);
    });

    it("refuses another provider and unknown ids", async () => {
      t.connectors.meta.script = { accounts: [] };
      const created = (await t.request("POST", "/credentials", { headers: admin, payload: META_BODY })).body as {
        id: string;
      };

      const otherProvider = await t.request("PUT", `/credentials/${created.id}`, {
        headers: admin,
        payload: {
          provider: "adjust",
          kind: "api_token",
          label: "Adjust",
          secret: { api_token: "t" },
        },
      });
      const missing = await t.request("PUT", "/credentials/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21", {
        headers: admin,
        payload: META_BODY,
      });
      const malformed = await t.request("PUT", "/credentials/not-a-uuid", { headers: admin, payload: META_BODY });

      expect(otherProvider.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "provider" } });
      expect(missing).toEqual({ status: 404, body: { code: "CREDENTIAL_NOT_FOUND" } });
      expect(malformed.body).toEqual({ code: "VALIDATION_FAILED", params: { field: "id" } });
    });
  });
});
