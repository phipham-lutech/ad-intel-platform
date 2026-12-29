import { randomBytes } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";

import { runCredentialCheck, type CredentialCheckStore, type StoredCredential } from "./credential-check-job";
import { secretReader } from "./readable";

const cipher = new SecretCipher(randomBytes(32).toString("base64"));
const otherKey = new SecretCipher(randomBytes(32).toString("base64"));
const read = secretReader((stored) => cipher.decrypt(stored));

const META_SECRET = { access_token: "token", app_secret: "app-secret" };

function credential(over: Partial<StoredCredential> = {}): StoredCredential {
  return {
    id: "cred-1",
    platform: "meta",
    secretEnc: cipher.encrypt(JSON.stringify(META_SECRET)),
    meta: { app_id: "123" },
    status: "active",
    errorCode: null,
    ...over,
  };
}

const foreign = otherKey.encrypt(JSON.stringify(META_SECRET));

function setup(credentials: StoredCredential[], changed = true) {
  const calls: string[] = [];
  const answer = (what: string) => (item: StoredCredential) => {
    calls.push(`${what} ${item.id}`);
    return Promise.resolve(changed);
  };
  const store: CredentialCheckStore = {
    list: () => Promise.resolve(credentials),
    markUnreadable: answer("mark"),
    clearUnreadable: answer("clear"),
    syncAlerts: () => {
      calls.push("alerts");
      return Promise.resolve();
    },
  };
  const logger = { info: jest.fn(), warn: jest.fn() };
  return { calls, logger, run: () => runCredentialCheck({ store, readable: read, logger }) };
}

describe("runCredentialCheck", () => {
  it("marks an active credential encrypted with another key, then brings the alerts in step", async () => {
    const { calls, logger, run } = setup([credential({ secretEnc: foreign }), credential({ id: "cred-2" })]);

    expect(await run()).toEqual({ checked: 2, unreadable: 1, recovered: 0 });

    expect(calls).toEqual(["mark cred-1", "alerts"]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("meta credential cred-1"));
  });

  it("turns a credential active again once its secret can be read", async () => {
    const { calls, run } = setup([credential({ status: "error", errorCode: "SECRET_UNREADABLE" })]);
    expect(await run()).toEqual({ checked: 1, unreadable: 0, recovered: 1 });
    expect(calls).toEqual(["clear cred-1", "alerts"]);
  });

  it.each([
    ["still cannot be read", { status: "error", errorCode: "SECRET_UNREADABLE", secretEnc: foreign }],
    ["was refused by its platform", { status: "error", errorCode: "META_190" }],
    ["is in error without a code", { status: "error", errorCode: null }],
  ] as const)("leaves a credential alone that %s", async (_name, over) => {
    const { calls, run } = setup([credential(over)]);
    expect(await run()).toEqual({ checked: 1, unreadable: 0, recovered: 0 });
    expect(calls).toEqual(["alerts"]);
  });

  it("counts and logs nothing when the credential changed meanwhile", async () => {
    const { logger, run } = setup([credential({ secretEnc: foreign })], false);
    expect(await run()).toEqual({ checked: 1, unreadable: 0, recovered: 0 });
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("secretReader", () => {
  const stored = (platform: string, secret: unknown, meta = {}) => ({
    platform,
    secretEnc: cipher.encrypt(JSON.stringify(secret)),
    meta,
  });

  it.each([
    ["meta", META_SECRET, { app_id: "123" }],
    ["adjust", { api_token: "t" }, {}],
    ["ads_management", { base_url: "https://am.example.test", api_key: "k" }, {}],
    ["google", { any: "shape" }, {}],
    ["tiktok", { any: "shape" }, {}],
  ])("reads the secret of %s and refuses it under another key", (platform, secret, meta) => {
    expect(read(stored(platform, secret, meta))).toBe(true);
    expect(read({ platform, secretEnc: otherKey.encrypt(JSON.stringify(secret)), meta })).toBe(false);
  });

  it.each([
    ["meta without an app id", stored("meta", META_SECRET)],
    ["meta without an app secret", stored("meta", { access_token: "t" }, { app_id: "123" })],
    ["adjust without a token", stored("adjust", {})],
    ["ads_management without a URL", stored("ads_management", { api_key: "k" })],
  ])("refuses %s, as its pull does", (_name, item) => {
    expect(read(item)).toBe(false);
  });
});
