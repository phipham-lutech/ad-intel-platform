import { loadCreativeIdentityEnv } from "./config";

describe("creative identity config", () => {
  it("defaults the Hamming threshold to 6 bits", () => {
    expect(loadCreativeIdentityEnv({}).CREATIVE_PHASH_MAX_HAMMING).toBe(6);
  });

  it("reads the threshold from the environment and rejects values outside 0..64", () => {
    expect(loadCreativeIdentityEnv({ CREATIVE_PHASH_MAX_HAMMING: "10" }).CREATIVE_PHASH_MAX_HAMMING).toBe(10);
    expect(() => loadCreativeIdentityEnv({ CREATIVE_PHASH_MAX_HAMMING: "65" })).toThrow();
    expect(() => loadCreativeIdentityEnv({ CREATIVE_PHASH_MAX_HAMMING: "-1" })).toThrow();
  });
});
