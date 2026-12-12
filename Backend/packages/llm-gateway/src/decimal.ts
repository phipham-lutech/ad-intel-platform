const MICRO = 1_000_000n;
const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

// USD tính ở 6 chữ số thập phân bằng BigInt: không dùng số thực cho tiền (spec §8.3).
export function parseMicroUsd(value: string): bigint | null {
  const match = DECIMAL.exec(value.trim());
  if (match === null) return null;
  const whole = BigInt(match[1] ?? "0");
  const fraction = BigInt(((match[2] ?? "") + "000000").slice(0, 6));
  return whole * MICRO + fraction;
}

export function formatMicroUsd(micro: bigint): string {
  const whole = micro / MICRO;
  const fraction = (micro % MICRO).toString().padStart(6, "0");
  return `${whole.toString()}.${fraction}`;
}

// price là USD cho 1 triệu token; kết quả làm tròn half-up ở 6 chữ số.
export function tokenCostMicroUsd(tokens: number, pricePerMillionTokens: bigint): bigint {
  return (BigInt(tokens) * pricePerMillionTokens + MICRO / 2n) / MICRO;
}
