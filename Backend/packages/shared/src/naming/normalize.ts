// Ad Platforms may return Vietnamese letters decomposed (NFD). Every name is brought to NFC before it is split or
// compared, so the same visible name always gives the same Attribute values.
export function normalizeName(name: string): string {
  return name.normalize("NFC").trim();
}

// Duplicating an Ad in Ads Manager appends " (2)", " (3)", ... to its name; the copy number is never a value.
const COPY_SUFFIX = /\s*\(\d+\)$/u;

export function stripCopySuffix(token: string): string {
  return normalizeName(token).replace(COPY_SUFFIX, "");
}

// Comparison key for catalog values: NFC, copy suffix dropped, lower case, runs of spaces and dashes folded to one
// underscore.
export function valueKey(value: string): string {
  return stripCopySuffix(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}
