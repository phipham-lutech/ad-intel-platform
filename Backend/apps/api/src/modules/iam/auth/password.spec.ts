import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password";
import { FAST_SCRYPT } from "./testing/test-app";

describe("scrypt password hashing", () => {
  it("round-trips and stores the parameters in the hash", async () => {
    const hash = await hashPassword("correct horse battery staple", FAST_SCRYPT);
    expect(hash).toMatch(/^scrypt\$1024\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("correct horse battery stapl", hash)).toBe(false);
  });

  it("uses a random salt per hash", async () => {
    const [a, b] = await Promise.all([hashPassword("same", FAST_SCRYPT), hashPassword("same", FAST_SCRYPT)]);
    expect(a).not.toBe(b);
  });

  it("treats canonically equivalent unicode as the same password", async () => {
    const hash = await hashPassword("café au lait 2026", FAST_SCRYPT);
    expect(await verifyPassword("café au lait 2026", hash)).toBe(true);
  });

  it("verifies with the default production cost", async () => {
    const hash = await hashPassword("production cost check");
    expect(hash).toMatch(/^scrypt\$65536\$8\$1\$/);
    expect(await verifyPassword("production cost check", hash)).toBe(true);
  });

  it("returns false for malformed stored hashes instead of throwing", async () => {
    for (const stored of ["", "plain", "bcrypt$1$2$3$a$b", "scrypt$x$8$1$AAAA$AAAA", "scrypt$1024$8$1$$"]) {
      expect(await verifyPassword("anything", stored)).toBe(false);
    }
  });

  it("runs a dummy verification for unknown accounts", async () => {
    await expect(verifyAgainstDummy("whatever")).resolves.toBeUndefined();
  });
});
