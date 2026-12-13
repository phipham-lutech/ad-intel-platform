import { generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode, RECOVERY_CODE_COUNT } from "./recovery-codes";

describe("recovery codes", () => {
  it("generates 10 unique codes in xxxx-xxxx-xxxx form", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(RECOVERY_CODE_COUNT).toBe(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  });

  it("hashes the normalized form so case, dashes and spaces do not matter", () => {
    expect(normalizeRecoveryCode(" K3C9-2MFA x81q ")).toBe("k3c92mfax81q");
    expect(hashRecoveryCode("K3C9-2MFA-X81Q")).toBe(hashRecoveryCode("k3c9 2mfa x81q"));
    expect(hashRecoveryCode("k3c9-2mfa-x81q")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRecoveryCode("k3c9-2mfa-x81q")).not.toBe(hashRecoveryCode("k3c9-2mfa-x81r"));
  });
});
