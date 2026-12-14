import { generateApiKey, hashApiKey } from "./api-key.secret";

describe("API key secret", () => {
  it("builds prefix.secret and hashes the whole key with SHA-256 hex", () => {
    const key = generateApiKey();
    expect(key.plain).toMatch(/^aik_[0-9a-f]{8}\.[A-Za-z0-9_-]{43}$/);
    expect(key.plain.startsWith(`${key.prefix}.`)).toBe(true);
    expect(key.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(key.hash).toBe(hashApiKey(key.plain));
    expect(key.hash).not.toContain(key.plain.split(".")[1] ?? "unreachable");
  });

  it("hashes a known key to a fixed digest, the vector the Cost Export must reproduce", () => {
    expect(hashApiKey("aik_00000000.test")).toBe("00e49496ace02e3d5daf984c2c335994606a3c418c2d9494d4912ccf7662bdcc");
  });

  it("does not repeat", () => {
    const hashes = new Set(Array.from({ length: 50 }, () => generateApiKey().hash));
    expect(hashes.size).toBe(50);
  });
});
