const PLAIN = /^\d+(?:\.\d+)?$/;
const GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const EXPONENT = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/i;

export const DIVISION_SCALE = 18;

function expandExponent(text: string): string {
  const match = EXPONENT.exec(text);
  if (match === null) return text;
  const [, whole = "", fraction = "", exponent = "0"] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  if (point <= 0) return `0.${"0".repeat(-point)}${digits}`.replace(/0+$/, "").replace(/\.$/, "");
  if (point >= digits.length) return digits + "0".repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

// Số JSON ⇒ chuỗi thập phân thường, không dạng mũ (giữ dấu âm). `null` nếu không hữu hạn.
export function plainDecimalOfNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  return value < 0 ? `-${expandExponent(String(-value))}` : expandExponent(String(value));
}

function isPositive(text: string): boolean {
  return /[1-9]/.test(text);
}

// Chuỗi hoặc số ⇒ chuỗi thập phân DƯƠNG ("26,170.00" ⇒ "26170.00"); mọi giá trị khác (rỗng, "-", chữ, 0, âm) ⇒ null.
// Tỷ giá bằng 0 hay âm không bao giờ là số đúng nên coi như không đọc được.
export function decimalOf(raw: unknown): string | null {
  let text: string | null = null;
  if (typeof raw === "number") {
    text = raw > 0 ? plainDecimalOfNumber(raw) : null;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (PLAIN.test(trimmed)) text = trimmed;
    else if (GROUPED.test(trimmed)) text = trimmed.replaceAll(",", "");
  }
  return text !== null && isPositive(text) ? text : null;
}

interface ScaledDecimal {
  readonly units: bigint;
  readonly scale: number;
}

function scaledOf(text: string): ScaledDecimal {
  const [whole = "0", fraction = ""] = text.split(".");
  return { units: BigInt(whole + fraction), scale: fraction.length };
}

// a / b bằng số học thập phân (BigInt), làm tròn nửa lên ở `DIVISION_SCALE` chữ số, bỏ số 0 thừa ở đuôi. Không dùng
// số thực để tỷ giá không bị sai số nhị phân.
export function divideDecimal(a: string, b: string): string {
  const left = scaledOf(a);
  const right = scaledOf(b);
  if (right.units === 0n) throw new RangeError("Chia cho 0.");
  const numerator = left.units * 10n ** BigInt(right.scale + DIVISION_SCALE);
  const denominator = right.units * 10n ** BigInt(left.scale);
  const quotient = (2n * numerator + denominator) / (2n * denominator);
  const padded = quotient.toString().padStart(DIVISION_SCALE + 1, "0");
  const whole = padded.slice(0, padded.length - DIVISION_SCALE);
  const fraction = padded.slice(padded.length - DIVISION_SCALE).replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}
