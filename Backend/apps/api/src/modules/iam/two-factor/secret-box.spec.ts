import { randomBytes } from "node:crypto";

import { openSecret, parseEncryptionKey, sealSecret } from "./secret-box";

describe("secret box", () => {
  const key = randomBytes(32);

  it("round-trips a secret bound to its owner", () => {
    const sealed = sealSecret(key, "user-1", Buffer.from("top secret"));
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain(Buffer.from("top secret").toString("base64"));
    expect(openSecret(key, "user-1", sealed)?.toString()).toBe("top secret");
  });

  it("uses a fresh nonce on every seal", () => {
    expect(sealSecret(key, "u", Buffer.from("x"))).not.toBe(sealSecret(key, "u", Buffer.from("x")));
  });

  it("refuses another owner, another key and tampered or malformed input", () => {
    const sealed = sealSecret(key, "user-1", Buffer.from("top secret"));
    expect(openSecret(key, "user-2", sealed)).toBeNull();
    expect(openSecret(randomBytes(32), "user-1", sealed)).toBeNull();
    const parts = sealed.split(".");
    const flipped = Buffer.from(parts[3] ?? "", "base64url");
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(
      openSecret(key, "user-1", [parts[0], parts[1], parts[2], flipped.toString("base64url")].join(".")),
    ).toBeNull();
    expect(openSecret(key, "user-1", "garbage")).toBeNull();
    expect(openSecret(key, "user-1", "v2.a.b.c")).toBeNull();
  });

  it("parses a base64 or hex 32 byte key and rejects anything else", () => {
    const raw = randomBytes(32);
    expect(parseEncryptionKey(raw.toString("base64"))?.equals(raw)).toBe(true);
    expect(parseEncryptionKey(raw.toString("hex"))?.equals(raw)).toBe(true);
    expect(parseEncryptionKey(undefined)).toBeNull();
    expect(parseEncryptionKey(randomBytes(16).toString("base64"))).toBeNull();
    expect(parseEncryptionKey("short")).toBeNull();
  });
});
