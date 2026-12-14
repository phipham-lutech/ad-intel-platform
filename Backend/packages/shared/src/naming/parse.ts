import { MAX_ATTRIBUTE_VALUE_LENGTH, NUMERIC_ATTRIBUTE } from "./attributes";
import { normalizeName, valueKey } from "./normalize";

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
  if (token === "") return { ok: false, reason: "EMPTY_TOKEN" };
  if (token.length > MAX_ATTRIBUTE_VALUE_LENGTH) return { ok: false, reason: "VALUE_TOO_LONG" };
  if (attribute === NUMERIC_ATTRIBUTE) {
    return NUMBER_PATTERN.test(token) ? { ok: true, value: token } : { ok: false, reason: "INVALID_NUMBER" };
  }
  if (catalog === undefined) return { ok: true, value: token };
  const key = valueKey(token);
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
