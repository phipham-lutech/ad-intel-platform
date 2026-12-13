import { MASK, redactSecrets } from "./audit.redact";

describe("redactSecrets", () => {
  it("replaces values of secret-looking keys with the mask at any depth", () => {
    const result = redactSecrets({
      label: "Meta system user",
      secret: { access_token: "EAAB123", app_secret: "s3cr3t" },
      nested: { list: [{ password: "p", name: "ok" }] },
      api_key: "adk_live_1",
      client_secret: "x",
      Authorization: "Bearer abc",
    });
    expect(result).toEqual({
      label: "Meta system user",
      secret: MASK,
      nested: { list: [{ password: MASK, name: "ok" }] },
      api_key: MASK,
      client_secret: MASK,
      Authorization: MASK,
    });
  });

  it("masks password, totp, recovery, hash and private key fields", () => {
    expect(
      redactSecrets({
        current_password: "a",
        newPassword: "b",
        totp_code: "123456",
        recovery_code: "r",
        password_hash: "h",
        key_hash: "k",
        private_key: "pk",
        csrf_token: "c",
      }),
    ).toEqual({
      current_password: MASK,
      newPassword: MASK,
      totp_code: MASK,
      recovery_code: MASK,
      password_hash: MASK,
      key_hash: MASK,
      private_key: MASK,
      csrf_token: MASK,
    });
  });

  it("keeps identifiers and timestamps whose names merely mention a secret word", () => {
    expect(redactSecrets({ credential_id: "c1", secret_id: "s1", rotated_at: "t", token_count: 3 })).toEqual({
      credential_id: "c1",
      secret_id: "s1",
      rotated_at: "t",
      token_count: 3,
    });
  });

  it("leaves null and non-object inputs alone and does not mutate the input", () => {
    const input = { secret: "x", list: [1, "a", null] };
    const result = redactSecrets(input);
    expect(input.secret).toBe("x");
    expect(result).toEqual({ secret: MASK, list: [1, "a", null] });
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets("plain")).toBe("plain");
    expect(redactSecrets(7)).toBe(7);
  });

  it("stops at a depth limit instead of recursing forever", () => {
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    const result = redactSecrets(cyclic) as { name: string; self: unknown };
    expect(result.name).toBe("loop");
    expect(JSON.stringify(result)).toContain(MASK);
  });

  it("masks a bare TOTP code but keeps compound code names readable", () => {
    expect(redactSecrets({ code: "123456", currency_code: "USD", country_code: "VN" })).toEqual({
      code: MASK,
      currency_code: "USD",
      country_code: "VN",
    });
  });
});
