// Ad Platforms may return Vietnamese letters decomposed (NFD). Every name is brought to NFC before it is split or
// compared, so the same visible name always gives the same Attribute values.
export function normalizeName(name: string): string {
  return name.normalize("NFC").trim();
}

// Comparison key for catalog values: NFC, lower case, runs of spaces and dashes folded to one underscore.
export function valueKey(value: string): string {
  return normalizeName(value)
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}
