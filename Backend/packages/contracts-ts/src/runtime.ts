import { z } from "zod";

// JSON Schema measures string length in code points; JS string length counts UTF-16 units.
export function codePointLength(value: string): number {
  return Array.from(value).length;
}

export function text(min: number, max: number | null) {
  const message =
    max === null
      ? `must have at least ${String(min)} characters`
      : `must have ${String(min)}..${String(max)} characters`;
  return z.string().refine((value) => {
    const length = codePointLength(value);
    return length >= min && (max === null || length <= max);
  }, message);
}

export function pattern(source: string, min: number, max: number | null) {
  return text(min, max).regex(new RegExp(source, "u"));
}

export function int(min: number, max: number) {
  return z.int().min(min).max(max);
}
