import { AdjustPlatformError } from "./errors";
import { plainDecimalOfNumber } from "../fx/decimal";

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
// Adjust trả số ở dạng chuỗi ("0", "12.5") nhưng đôi khi là số JSON. Thiếu hoặc null ⇒ `null` (Pending, chưa có số),
// bằng 0 ⇒ "0" (Zero); không phân biệt hai ca này thì Evaluation sẽ coi Pending là Zero. Giá trị khác ⇒ lỗi, không
// đoán.
export function metricValueOf(raw: unknown, column: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    if (DECIMAL.test(trimmed)) return trimmed;
  } else if (typeof raw === "number") {
    const plain = plainDecimalOfNumber(raw);
    if (plain !== null) return plain;
  }
  throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: `cột ${column} không phải số` });
}

export function dimensionValueOf(raw: unknown, column: string, required: true): string;
export function dimensionValueOf(raw: unknown, column: string, required: false): string | null;
export function dimensionValueOf(raw: unknown, column: string, required: boolean): string | null {
  if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (required) throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: `thiếu cột ${column}` });
  return null;
}
