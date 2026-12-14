// Số học chính xác (bigint) cho verifier: so con số trong text_vi với dữ kiện trong Evidence Pack mà không qua float.
// Mọi Decimal ở đây là giá trị tuyệt đối: câu "giảm 0,012" khớp dữ kiện -0.0120.
export interface Decimal {
  readonly units: bigint;
  readonly scale: number;
}

export interface StatedNumber {
  readonly raw: string;
  // Một số văn bản có thể đọc theo nhiều cách ("3.120" là 3,12 hoặc 3120); chỉ cần một cách khớp là đủ.
  readonly readings: readonly Decimal[];
  readonly percent: boolean;
}

export interface ExtractedText {
  readonly numbers: readonly StatedNumber[];
  readonly evidenceMentions: readonly string[];
  readonly cohortDays: readonly number[];
  readonly dateParts: readonly number[];
}

const PLAIN_DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const WORD_EDGE = String.raw`(?<![\p{L}\p{N}_])`;
const WORD_END = String.raw`(?![\p{L}\p{N}_])`;
const EVIDENCE_TOKEN = new RegExp(`${WORD_EDGE}E(\\d{1,4})${WORD_END}`, "gu");
const GATE_TOKEN = new RegExp(`${WORD_EDGE}G[1-5]${WORD_END}`, "gu");
const COHORT_TOKEN = new RegExp(`${WORD_EDGE}D(\\d{1,2})${WORD_END}`, "giu");
const DATE_TOKEN = /(?<![\p{L}\p{N}_.,/-])(\d{1,4})([/-])(\d{1,2})(?:\2(\d{1,4}))?(?![\p{L}\p{N}_]|[.,/-]\d)/gu;
const NUMBER_TOKEN = /(?<![\p{L}\p{N}_.,])(\d+(?:[.,]\d+)*)(\s?%)?/gu;

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function fromDigits(integerPart: string, fraction: string): Decimal {
  return { units: BigInt(`${integerPart}${fraction}`), scale: fraction.length };
}

export function decimalFromString(text: string): Decimal | null {
  if (!PLAIN_DECIMAL.test(text)) return null;
  const [integerPart = "", fraction = ""] = text.replace(/^-/, "").split(".");
  return fromDigits(integerPart, fraction);
}

export function decimalFromCount(count: number): Decimal {
  return { units: BigInt(Math.abs(Math.trunc(count))), scale: 0 };
}

export function times100(value: Decimal): Decimal {
  return { units: value.units * 100n, scale: value.scale };
}

// `stated` là con số ghi trong text; nó khớp `actual` khi `actual` làm tròn về đúng số chữ số thập phân mà `stated`
// hiển thị (sai lệch tối đa nửa đơn vị ở chữ số cuối).
export function matchesWithinRounding(stated: Decimal, actual: Decimal): boolean {
  const scale = Math.max(stated.scale, actual.scale);
  const left = stated.units * pow10(scale - stated.scale);
  const right = actual.units * pow10(scale - actual.scale);
  const difference = left > right ? left - right : right - left;
  return 2n * difference <= pow10(scale - stated.scale);
}

function readingsOf(token: string): Decimal[] {
  const hasDot = token.includes(".");
  const hasComma = token.includes(",");
  if (!hasDot && !hasComma) return [fromDigits(token, "")];
  if (hasDot && hasComma) {
    const split = Math.max(token.lastIndexOf("."), token.lastIndexOf(","));
    return [fromDigits(token.slice(0, split).replace(/[.,]/g, ""), token.slice(split + 1))];
  }
  const parts = token.split(hasDot ? "." : ",");
  if (parts.length === 2) {
    const [integerPart = "", fraction = ""] = parts;
    const readings = [fromDigits(integerPart, fraction)];
    if (fraction.length === 3 && integerPart.length <= 3 && !integerPart.startsWith("0")) {
      readings.push(fromDigits(`${integerPart}${fraction}`, ""));
    }
    return readings;
  }
  const groups = parts.slice(1);
  return groups.every((group) => group.length === 3) ? [fromDigits(parts.join(""), "")] : [];
}

function stripAll(text: string, pattern: RegExp, collect: (match: RegExpMatchArray) => void): string {
  for (const match of text.matchAll(pattern)) collect(match);
  return text.replace(pattern, " ");
}

export function extractStatedNumbers(text: string): ExtractedText {
  const evidenceMentions: string[] = [];
  const cohortDays: number[] = [];
  const dateParts: number[] = [];
  let rest = stripAll(text, EVIDENCE_TOKEN, (match) => evidenceMentions.push(match[0]));
  rest = stripAll(rest, GATE_TOKEN, () => undefined);
  rest = stripAll(rest, COHORT_TOKEN, (match) => cohortDays.push(Number(match[1])));
  rest = stripAll(rest, DATE_TOKEN, (match) => {
    for (const part of [match[1], match[3], match[4]]) if (part !== undefined) dateParts.push(Number(part));
  });
  const numbers: StatedNumber[] = [];
  for (const match of rest.matchAll(NUMBER_TOKEN)) {
    const token = match[1];
    if (token === undefined) continue;
    numbers.push({ raw: match[0].trim(), readings: readingsOf(token), percent: match[2] !== undefined });
  }
  return { numbers, evidenceMentions, cohortDays, dateParts };
}
