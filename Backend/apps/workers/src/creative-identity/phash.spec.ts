import sharp from "sharp";

import { PHASH_BITS, PHASH_HEX_LENGTH, computePHash, hammingDistance, isPHash } from "./phash";

const SIZE = 256;

// A photo-like test picture: smooth gradients plus a few hard shapes, so the low frequencies carry the identity.
async function picture(seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const offset = (y * SIZE + x) * 3;
      const blob = Math.hypot(x - (60 + seed * 37), y - (90 + seed * 23)) < 50 + seed * 4 ? 120 : 0;
      raw[offset] = (x * (1 + seed) + blob) % 256;
      raw[offset + 1] = (y * 2 + seed * 40 + blob) % 256;
      raw[offset + 2] = ((x + y) / 2 + seed * 90) % 256;
    }
  }
  return sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .png()
    .toBuffer();
}

describe("pHash", () => {
  it("is a 64-bit value written as 16 lowercase hex digits", async () => {
    const hash = await computePHash(await picture(1));
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(PHASH_BITS).toBe(64);
    expect(PHASH_HEX_LENGTH).toBe(16);
    expect(isPHash(hash)).toBe(true);
    expect(isPHash("xyz")).toBe(false);
    expect(isPHash("ABCDEF0123456789")).toBe(false);
  });

  it("is deterministic", async () => {
    const image = await picture(2);
    expect(await computePHash(image)).toBe(await computePHash(image));
  });

  it("keeps the same picture close when it is compressed differently or resized", async () => {
    const original = await picture(1);
    const base = await computePHash(original);
    const variants = [
      await sharp(original).jpeg({ quality: 90 }).toBuffer(),
      await sharp(original).jpeg({ quality: 35 }).toBuffer(),
      await sharp(original).webp({ quality: 50 }).toBuffer(),
      await sharp(original).resize(128, 128).jpeg({ quality: 70 }).toBuffer(),
      await sharp(original).resize(640, 640).png().toBuffer(),
    ];
    for (const variant of variants) {
      expect(hammingDistance(base, await computePHash(variant))).toBeLessThanOrEqual(4);
    }
  });

  it("puts different pictures far apart", async () => {
    const first = await computePHash(await picture(0));
    for (const seed of [1, 2, 3, 4]) {
      expect(hammingDistance(first, await computePHash(await picture(seed)))).toBeGreaterThan(10);
    }
  });

  it("rejects bytes that are not an image", async () => {
    await expect(computePHash(Buffer.from("not an image"))).rejects.toThrow();
  });
});

describe("hammingDistance", () => {
  it("counts differing bits", () => {
    expect(hammingDistance("0000000000000000", "0000000000000000")).toBe(0);
    expect(hammingDistance("0000000000000000", "ffffffffffffffff")).toBe(64);
    expect(hammingDistance("00000000000000ff", "0000000000000f0f")).toBe(8);
  });

  it("refuses values that are not pHash strings", () => {
    expect(() => hammingDistance("abc", "0000000000000000")).toThrow();
  });
});
