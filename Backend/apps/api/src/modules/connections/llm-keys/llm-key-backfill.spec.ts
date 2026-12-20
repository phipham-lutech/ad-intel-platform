import { planLlmKeyBackfill } from "./llm-key-backfill";

import type { LegacyCredentialRow } from "./llm-key-backfill";

const row = (overrides: Partial<LegacyCredentialRow>): LegacyCredentialRow => ({
  id: "c-1",
  platform_code: "gemini",
  kind: "api_key",
  status: "active",
  secret_enc: "enc-1",
  label: "Gemini chính",
  ...overrides,
});

const fields: Record<string, Record<string, string>> = {
  "enc-1": { api_key: "AIza-secret-a1b2" },
  "enc-2": { base_url: "https://gw.example", auth_token: "tok-9z8y" },
};
const decrypt = (secretEnc: string) => fields[secretEnc] ?? null;

describe("planLlmKeyBackfill", () => {
  it("copies active LLM credentials with the last four characters and the default model", () => {
    const plan = planLlmKeyBackfill([row({})], decrypt, new Set(), new Set());
    expect(plan.items).toEqual([
      expect.objectContaining({
        credentialId: "c-1",
        provider: "gemini",
        label: "Gemini chính",
        keyLast4: "a1b2",
        secretEnc: "enc-1",
        rpdLimit: 1500,
      }),
    ]);
    expect(plan.items[0]?.model).not.toBe("");
    expect(plan.skipped).toEqual([]);
  });

  it("ignores non-LLM platforms and inactive credentials", () => {
    const plan = planLlmKeyBackfill(
      [row({ id: "m", platform_code: "meta" }), row({ id: "i", status: "error" })],
      decrypt,
      new Set(),
      new Set(),
    );
    expect(plan.items).toEqual([]);
    expect(plan.skipped).toEqual([]);
  });

  it("uses the gateway auth token for Claude and keeps the encrypted payload as-is", () => {
    const plan = planLlmKeyBackfill(
      [row({ id: "claude", platform_code: "anthropic", secret_enc: "enc-2", label: "" })],
      decrypt,
      new Set(),
      new Set(),
    );
    expect(plan.items[0]).toMatchObject({ provider: "anthropic", keyLast4: "9z8y", secretEnc: "enc-2" });
    expect(plan.items[0]?.label).toBe("anthropic 9z8y");
  });

  it("skips a secret that was already copied, so a second run changes nothing", () => {
    const plan = planLlmKeyBackfill([row({})], decrypt, new Set(["enc-1"]), new Set());
    expect(plan.items).toEqual([]);
    expect(plan.skipped).toEqual([{ credentialId: "c-1", reason: "already_copied" }]);
  });

  it("reports a secret that cannot be decrypted instead of copying it", () => {
    const plan = planLlmKeyBackfill([row({ secret_enc: "broken" })], decrypt, new Set(), new Set());
    expect(plan.items).toEqual([]);
    expect(plan.skipped).toEqual([{ credentialId: "c-1", reason: "decrypt_failed" }]);
  });

  it("adds a numbered suffix when the label is already used for the same provider", () => {
    const plan = planLlmKeyBackfill(
      [row({ id: "a" }), row({ id: "b", secret_enc: "enc-3" })],
      (secretEnc) => (secretEnc === "enc-3" ? { api_key: "AIza-other-zzzz" } : decrypt(secretEnc)),
      new Set(),
      new Set(["gemini\u0000Gemini chính"]),
    );
    expect(plan.items.map((item) => item.label)).toEqual(["Gemini chính (2)", "Gemini chính (3)"]);
  });
});
