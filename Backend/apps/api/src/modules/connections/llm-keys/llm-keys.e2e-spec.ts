import { CredentialRejectedError, PlatformUnavailableError } from "../connections.errors";
import { createConnectionsTestApp } from "../testing/connections-test-app";

import type { ConnectionsTestApp } from "../testing/connections-test-app";

const GEMINI_BODY = { provider: "gemini", label: "Gemini chính", secret: { api_key: "AIzaSy-secret-key-9f3a" } };
const CLAUDE_BODY = {
  provider: "anthropic",
  label: "Claude gateway",
  secret: { base_url: "https://gateway.example.com", auth_token: "tok-secret-7788", custom_headers: "X-Team: ads" },
};
const VIEW_KEYS = [
  "cooldown_until",
  "created_at",
  "id",
  "key_last4",
  "label",
  "last_error_code",
  "last_tested_at",
  "model",
  "provider",
  "rpd_limit",
  "rpm_limit",
  "status",
  "tpm_limit",
  "updated_at",
  "used_today",
];
const SECRET_PATTERN = /AIzaSy|tok-secret|secret_enc|api_key|auth_token/;

describe("llm keys", () => {
  let t: ConnectionsTestApp;
  let admin: Record<string, string>;

  const create = (payload: unknown = GEMINI_BODY) => t.request("POST", "/llm-keys", { headers: admin, payload });
  const idOf = (response: { body: unknown }): string => (response.body as { id: string }).id;

  beforeEach(async () => {
    t = await createConnectionsTestApp();
    admin = await t.addUser("admin", { roleCode: "admin" });
    await t.stepUp(admin);
  });

  afterEach(async () => {
    await t.app.close();
  });

  it("checks the key with the provider, stores it encrypted and returns no secret", async () => {
    const response = await create();

    expect(response.status).toBe(201);
    const body = response.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(VIEW_KEYS);
    expect(body).toMatchObject({
      provider: "gemini",
      label: "Gemini chính",
      key_last4: "9f3a",
      status: "active",
      model: "gemini-2.5-flash",
      rpm_limit: 60,
      tpm_limit: 1_000_000,
      rpd_limit: 1500,
      used_today: 0,
      last_error_code: null,
      cooldown_until: null,
    });
    expect(JSON.stringify(response.body)).not.toMatch(SECRET_PATTERN);
    expect(t.connectors.gemini.seen).toHaveLength(1);
    const stored = [...t.llmKeys.rows.values()][0];
    expect(stored?.secretEnc.startsWith("v1:")).toBe(true);
    expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? ""))).toEqual(GEMINI_BODY.secret);
  });

  it("keeps several keys of the same provider in one shared pool", async () => {
    await create();
    await create({ ...GEMINI_BODY, label: "Gemini phụ", secret: { api_key: "AIzaSy-second-key-1b2c" } });
    await create(CLAUDE_BODY);

    const list = await t.request("GET", "/llm-keys", { headers: admin });

    const items = (list.body as { items: { provider: string; label: string }[] }).items;
    expect(items.map((item) => `${item.provider}:${item.label}`)).toEqual([
      "anthropic:Claude gateway",
      "gemini:Gemini chính",
      "gemini:Gemini phụ",
    ]);
    expect(JSON.stringify(list.body)).not.toMatch(SECRET_PATTERN);
  });

  it("stores a Claude gateway secret with its base url and headers, and shows only the last four", async () => {
    const response = await create(CLAUDE_BODY);

    expect(response.status).toBe(201);
    expect((response.body as { key_last4: string }).key_last4).toBe("7788");
    const stored = [...t.llmKeys.rows.values()][0];
    expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? ""))).toEqual(CLAUDE_BODY.secret);
  });

  it("answers 409 when the label is already used for the provider", async () => {
    await create();

    const again = await create({ ...GEMINI_BODY, secret: { api_key: "AIzaSy-other-key-0000" } });

    expect(again).toEqual({ status: 409, body: { code: "LLM_KEY_LABEL_TAKEN" } });
    expect(t.llmKeys.rows.size).toBe(1);
  });

  it("answers 422 CREDENTIAL_INVALID and stores nothing when the provider refuses the key", async () => {
    t.connectors.gemini.script = { fail: new CredentialRejectedError("gemini", "HTTP_400") };

    const response = await create();

    expect(response).toEqual({
      status: 422,
      body: { code: "CREDENTIAL_INVALID", params: { platform: "gemini", platform_error_code: "HTTP_400" } },
    });
    expect(t.llmKeys.rows.size).toBe(0);
  });

  it("answers 502 and stores nothing when the provider cannot answer", async () => {
    t.connectors.openai.script = { fail: new PlatformUnavailableError("openai") };

    const response = await create({ provider: "openai", label: "OpenAI", secret: { api_key: "sk-test-1234" } });

    expect(response.status).toBe(502);
    expect(t.llmKeys.rows.size).toBe(0);
  });

  it("rejects a bad body with 400 before calling the provider", async () => {
    const bad = [
      { ...GEMINI_BODY, provider: "bing" },
      { ...GEMINI_BODY, label: "  " },
      { ...GEMINI_BODY, model: "bad model!" },
      { ...GEMINI_BODY, rpm_limit: 0 },
      { ...GEMINI_BODY, extra: 1 },
      { ...GEMINI_BODY, secret: { api_key: "x", typo: "y" } },
      { ...GEMINI_BODY, secret: {} },
    ];
    for (const payload of bad) expect((await create(payload)).status).toBe(400);
    expect(t.connectors.gemini.seen).toHaveLength(0);
  });

  it("tests a key that is not saved yet without storing anything", async () => {
    const ok = await t.request("POST", "/llm-keys/test-draft", {
      headers: admin,
      payload: { provider: "gemini", secret: { api_key: "AIzaSy-draft-key" } },
    });
    t.connectors.gemini.script = { fail: new CredentialRejectedError("gemini", "HTTP_400") };
    const refused = await t.request("POST", "/llm-keys/test-draft", {
      headers: admin,
      payload: { provider: "gemini", secret: { api_key: "AIzaSy-draft-key" } },
    });

    expect(ok).toEqual({ status: 200, body: { ok: true } });
    expect(refused.status).toBe(422);
    expect(t.llmKeys.rows.size).toBe(0);
  });

  it("renames, changes limits and turns a key off and on", async () => {
    const id = idOf(await create());

    const off = await t.request("PATCH", `/llm-keys/${id}`, {
      headers: admin,
      payload: { label: "Gemini chính 2", status: "inactive", rpd_limit: 800 },
    });
    const on = await t.request("PATCH", `/llm-keys/${id}`, { headers: admin, payload: { status: "active" } });

    expect(off.body).toMatchObject({ label: "Gemini chính 2", status: "inactive", rpd_limit: 800 });
    expect(on.body).toMatchObject({ status: "active", last_error_code: null });
  });

  it("refuses an empty patch, a system-only status and an unknown key", async () => {
    const id = idOf(await create());

    const empty = await t.request("PATCH", `/llm-keys/${id}`, { headers: admin, payload: {} });
    const cooling = await t.request("PATCH", `/llm-keys/${id}`, { headers: admin, payload: { status: "cooling" } });
    const missing = await t.request("PATCH", "/llm-keys/3f2c8a8e-5b1d-4c2a-9a57-0d6f4f1b7c21", {
      headers: admin,
      payload: { label: "x" },
    });

    expect(empty.status).toBe(400);
    expect(cooling.status).toBe(400);
    expect(missing).toEqual({ status: 404, body: { code: "LLM_KEY_NOT_FOUND" } });
  });

  it("replaces the secret after the provider accepts it and brings the key back to active", async () => {
    const id = idOf(await create());
    const key = [...t.llmKeys.rows.values()][0];
    if (key !== undefined) t.llmKeys.rows.set(id, { ...key, status: "error", lastErrorCode: "invalid_key" });

    const replaced = await t.request("PUT", `/llm-keys/${id}/secret`, {
      headers: admin,
      payload: { secret: { api_key: "AIzaSy-new-key-4d5e" } },
    });

    expect(replaced.status).toBe(200);
    expect(replaced.body).toMatchObject({ status: "active", last_error_code: null, key_last4: "4d5e" });
    expect(JSON.stringify(replaced.body)).not.toMatch(SECRET_PATTERN);
    const stored = t.llmKeys.rows.get(id);
    expect(JSON.parse(t.cipher.decrypt(stored?.secretEnc ?? ""))).toEqual({ api_key: "AIzaSy-new-key-4d5e" });
  });

  it("keeps the old secret when the provider refuses the new one", async () => {
    const id = idOf(await create());
    const before = t.llmKeys.rows.get(id)?.secretEnc;
    t.connectors.gemini.script = { fail: new CredentialRejectedError("gemini", "HTTP_400") };

    const response = await t.request("PUT", `/llm-keys/${id}/secret`, {
      headers: admin,
      payload: { secret: { api_key: "AIzaSy-bad" } },
    });

    expect(response.status).toBe(422);
    expect(t.llmKeys.rows.get(id)?.secretEnc).toBe(before);
  });

  it("tests a stored key: ok clears the error, refused marks it error, unreachable keeps the status", async () => {
    const id = idOf(await create());

    t.connectors.gemini.script = { fail: new CredentialRejectedError("gemini", "HTTP_403") };
    const refused = await t.request("POST", `/llm-keys/${id}/test`, { headers: admin });
    t.connectors.gemini.script = { fail: new PlatformUnavailableError("gemini") };
    const unreachable = await t.request("POST", `/llm-keys/${id}/test`, { headers: admin });
    const listed = await t.request("GET", "/llm-keys", { headers: admin });
    t.connectors.gemini.script = { accounts: [] };
    const ok = await t.request("POST", `/llm-keys/${id}/test`, { headers: admin });

    expect(refused.body).toMatchObject({ status: "error", last_error_code: "invalid_key" });
    expect(unreachable.body).toMatchObject({ status: "error", last_error_code: "transient" });
    // The list still says why the key does not work, not that the last test could not reach the provider.
    expect(JSON.stringify(listed.body)).toContain('"last_error_code":"invalid_key"');
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: "active", last_error_code: null });
    expect((ok.body as { last_tested_at: string | null }).last_tested_at).not.toBeNull();
  });

  it("does not turn a key back on when a test succeeds on a key an admin switched off", async () => {
    const id = idOf(await create());
    await t.request("PATCH", `/llm-keys/${id}`, { headers: admin, payload: { status: "inactive" } });

    const tested = await t.request("POST", `/llm-keys/${id}/test`, { headers: admin });

    expect(tested.body).toMatchObject({ status: "inactive" });
  });

  it("marks a key whose secret cannot be decrypted as error without calling the provider", async () => {
    const id = idOf(await create());
    const key = t.llmKeys.rows.get(id);
    if (key !== undefined) t.llmKeys.rows.set(id, { ...key, secretEnc: "v1:broken" });
    t.connectors.gemini.seen.length = 0;

    const tested = await t.request("POST", `/llm-keys/${id}/test`, { headers: admin });

    expect(tested.body).toMatchObject({ status: "error", last_error_code: "decrypt_failed" });
    expect(t.connectors.gemini.seen).toHaveLength(0);
  });

  it("shows how many calls a key made today", async () => {
    const id = idOf(await create());
    t.llmKeys.usedToday.set(id, 42);

    const list = await t.request("GET", "/llm-keys", { headers: admin });

    expect((list.body as { items: { used_today: number }[] }).items[0]?.used_today).toBe(42);
  });

  it("deletes a key with 204 and answers 404 for it afterwards", async () => {
    const id = idOf(await create());

    const removed = await t.request("DELETE", `/llm-keys/${id}`, { headers: admin });
    const again = await t.request("DELETE", `/llm-keys/${id}`, { headers: admin });

    expect(removed).toEqual({ status: 204, body: null });
    expect(again).toEqual({ status: 404, body: { code: "LLM_KEY_NOT_FOUND" } });
    expect(t.llmKeys.rows.size).toBe(0);
  });

  it("requires step-up for secret writes and connections.manage for every write", async () => {
    const id = idOf(await create());
    const viewer = await t.addUser("viewer", { roleCode: "viewer", grants: ["connections.view"] });
    const fresh = await t.addUser("fresh", { roleCode: "admin" });

    const noStepUp = await t.request("POST", "/llm-keys", { headers: fresh, payload: GEMINI_BODY });
    const replaceNoStepUp = await t.request("PUT", `/llm-keys/${id}/secret`, {
      headers: fresh,
      payload: { secret: { api_key: "AIzaSy-x" } },
    });
    const deleteNoStepUp = await t.request("DELETE", `/llm-keys/${id}`, { headers: fresh });
    const forbidden = await t.request("POST", "/llm-keys", { headers: viewer, payload: GEMINI_BODY });
    const forbiddenPatch = await t.request("PATCH", `/llm-keys/${id}`, { headers: viewer, payload: { label: "x" } });
    const viewerList = await t.request("GET", "/llm-keys", { headers: viewer });

    expect(noStepUp).toEqual({ status: 401, body: { code: "STEP_UP_REQUIRED" } });
    expect(replaceNoStepUp.body).toEqual({ code: "STEP_UP_REQUIRED" });
    expect(deleteNoStepUp.body).toEqual({ code: "STEP_UP_REQUIRED" });
    expect(forbidden.status).toBe(403);
    expect(forbiddenPatch.status).toBe(403);
    expect(viewerList.status).toBe(200);
    expect(t.llmKeys.rows.size).toBe(1);
  });

  it("answers 503 on a write when no encryption key is configured", async () => {
    const bare = await createConnectionsTestApp({ withCipher: false });
    const headers = await bare.addUser("admin", { roleCode: "admin" });
    await bare.stepUp(headers);

    const response = await bare.request("POST", "/llm-keys", { headers, payload: GEMINI_BODY });
    await bare.app.close();

    expect(response).toEqual({ status: 503, body: { code: "CREDENTIAL_STORE_UNAVAILABLE" } });
  });

  it("writes audit records that carry no secret", async () => {
    const id = idOf(await create());
    await t.request("PATCH", `/llm-keys/${id}`, { headers: admin, payload: { label: "Đổi tên" } });
    await t.request("DELETE", `/llm-keys/${id}`, { headers: admin });

    const entries = t.audit.entries.filter((entry) => entry.action.includes("llm-keys"));
    expect(entries.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(entries)).not.toMatch(SECRET_PATTERN);
  });
});
