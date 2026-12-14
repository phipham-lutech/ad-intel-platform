import sharp from "sharp";

export const PHASH_BITS = 64;
export const PHASH_HEX_LENGTH = PHASH_BITS / 4;

const SAMPLE = 32;
const LOW_FREQUENCY = 8;
const PHASH_PATTERN = /^[0-9a-f]{16}$/;

export function isPHash(value: string): boolean {
  return PHASH_PATTERN.test(value);
}

function cosineTable(): number[][] {
  const table: number[][] = [];
  for (let u = 0; u < LOW_FREQUENCY; u += 1) {
    const row: number[] = [];
    for (let x = 0; x < SAMPLE; x += 1) {
      row.push(Math.cos(((2 * x + 1) * u * Math.PI) / (2 * SAMPLE)));
    }
    table.push(row);
  }
  return table;
}

const COSINES = cosineTable();

// Only the 8x8 lowest frequencies of the 2D DCT-II are needed, so the transform is computed for those directly.
function lowFrequencies(pixels: Uint8Array): number[] {
  const rows: number[][] = [];
  for (let u = 0; u < LOW_FREQUENCY; u += 1) {
    const cosines = COSINES[u] ?? [];
    const row: number[] = [];
    for (let y = 0; y < SAMPLE; y += 1) {
      let sum = 0;
      for (let x = 0; x < SAMPLE; x += 1) {
        sum += (pixels[y * SAMPLE + x] ?? 0) * (cosines[x] ?? 0);
      }
      row.push(sum);
    }
    rows.push(row);
  }
  const result: number[] = [];
  for (let v = 0; v < LOW_FREQUENCY; v += 1) {
    const cosines = COSINES[v] ?? [];
    for (let u = 0; u < LOW_FREQUENCY; u += 1) {
      const row = rows[u] ?? [];
      let sum = 0;
      for (let y = 0; y < SAMPLE; y += 1) {
        sum += (row[y] ?? 0) * (cosines[y] ?? 0);
      }
      result.push(sum);
    }
  }
  return result;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

// 64-bit perceptual hash: grayscale, 32x32, 2D DCT, keep the 8x8 lowest frequencies and set a bit where the
// coefficient is above the median of the AC terms. Re-encoding or resizing the same picture moves few bits.
export async function computePHash(image: Buffer): Promise<string> {
  const pixels = await sharp(image)
    .greyscale()
    .resize(SAMPLE, SAMPLE, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  const coefficients = lowFrequencies(pixels);
  const threshold = median(coefficients.slice(1));
  let bits = 0n;
  for (const coefficient of coefficients) {
    bits = (bits << 1n) | (coefficient > threshold ? 1n : 0n);
  }
  return bits.toString(16).padStart(PHASH_HEX_LENGTH, "0");
}

export function hammingDistance(a: string, b: string): number {
  if (!isPHash(a) || !isPHash(b)) {
    throw new Error("hammingDistance needs two 16-digit lowercase hex pHash values");
  }
  let differing = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (differing > 0n) {
    count += Number(differing & 1n);
    differing >>= 1n;
  }
  return count;
}
