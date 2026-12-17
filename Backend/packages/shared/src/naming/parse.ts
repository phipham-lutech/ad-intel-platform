import { MAX_ATTRIBUTE_VALUE_LENGTH, NUMERIC_ATTRIBUTE } from "./attributes";
import { normalizeName, stripCopySuffix, valueKey } from "./normalize";

import type { AttributeCatalog, CreativeAttribute } from "./attributes";
import type { NamingConventionSpec } from "./convention";

export type ParseFailureReason =
  "TOKEN_COUNT" | "EMPTY_TOKEN" | "VALUE_TOO_LONG" | "INVALID_NUMBER" | "VALUE_NOT_IN_CATALOG";

export type ParseResult =
  | { matched: true; attributes: Partial<Record<CreativeAttribute, string>> }
  | { matched: false; reason: ParseFailureReason; attribute?: CreativeAttribute };

const NUMBER_PATTERN = /^\d+(\.\d+)?$/;

export type ValueResult = { ok: true; value: string } | { ok: false; reason: ParseFailureReason };

// Checks one raw value for an Attribute: shape first, then the catalog (when given). The catalog spelling is returned.
export function resolveAttributeValue(
  attribute: CreativeAttribute,
  token: string,
  catalog: AttributeCatalog | undefined,
): ValueResult {
  const bare = stripCopySuffix(token);
  if (bare === "") return { ok: false, reason: "EMPTY_TOKEN" };
  if (bare.length > MAX_ATTRIBUTE_VALUE_LENGTH) return { ok: false, reason: "VALUE_TOO_LONG" };
  if (attribute === NUMERIC_ATTRIBUTE) {
    return NUMBER_PATTERN.test(bare) ? { ok: true, value: bare } : { ok: false, reason: "INVALID_NUMBER" };
  }
  if (catalog === undefined) return { ok: true, value: bare };
  const key = valueKey(bare);
  const canonical = (catalog[attribute] ?? []).find((value) => valueKey(value) === key);
  return canonical === undefined
    ? { ok: false, reason: "VALUE_NOT_IN_CATALOG" }
    : { ok: true, value: normalizeName(canonical) };
}

// All or nothing: one mapped token that does not fit means the whole name does not match, so a half read name never
// assigns a wrong Attribute. The name goes to the "no Attribute yet" queue instead. Pass the admin catalog to accept
// only listed values; without it any well formed value is accepted (preview of a draft convention).
export function parseCreativeName(spec: NamingConventionSpec, name: string, catalog?: AttributeCatalog): ParseResult {
  if (spec.fields.length === 0 || spec.separator === "") return { matched: false, reason: "TOKEN_COUNT" };
  // The separator is only brought to NFC, never trimmed: a space or tab separator must stay a real separator.
  const tokens = normalizeName(name)
    .split(spec.separator.normalize("NFC"))
    .map((token) => token.trim());
  const needed = Math.max(...spec.fields.map((field) => field.position)) + 1;
  if (tokens.length < needed) return { matched: false, reason: "TOKEN_COUNT" };
  const attributes: Partial<Record<CreativeAttribute, string>> = {};
  for (const field of spec.fields) {
    const result = resolveAttributeValue(field.attribute, tokens[field.position] ?? "", catalog);
    if (!result.ok) return { matched: false, reason: result.reason, attribute: field.attribute };
    attributes[field.attribute] = result.value;
  }
  return { matched: true, attributes };
}

// Width and height written anywhere in a name, "9x16", "16:9" or "1080x1920", not glued to other digits.
const RATIO_TOKEN = /(?<!\d)(\d{1,4}) ?[x:×] ?(\d{1,4})(?!\d)/giu;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// Reads aspect_ratio from a Creative name without any Naming Convention: the first width x height token whose reduced
// form is an active catalog value. Pixel sizes reduce too, so 1080x1920 reads as 9x16.
export function aspectRatioFromName(name: string, catalog: AttributeCatalog): string | null {
  const values = catalog.aspect_ratio ?? [];
  if (values.length === 0) return null;
  for (const match of normalizeName(name).matchAll(RATIO_TOKEN)) {
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width === 0 || height === 0) continue;
    const divisor = gcd(width, height);
    const key = `${String(width / divisor)}x${String(height / divisor)}`;
    const canonical = values.find((value) => valueKey(value) === key);
    if (canonical !== undefined) return normalizeName(canonical);
  }
  return null;
}
