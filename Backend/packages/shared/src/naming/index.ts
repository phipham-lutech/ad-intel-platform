export {
  ATTRIBUTE_SOURCES,
  CREATIVE_ATTRIBUTES,
  MAX_ATTRIBUTE_VALUE_LENGTH,
  NUMERIC_ATTRIBUTE,
  isCreativeAttribute,
  sourcePriority,
} from "./attributes";
export type { AttributeCatalog, AttributeSource, CreativeAttribute } from "./attributes";
export { validateConvention } from "./convention";
export type { ConventionIssue, ConventionIssueCode, NamingConventionSpec, NamingField } from "./convention";
export { normalizeName, valueKey } from "./normalize";
export { parseCreativeName } from "./parse";
export type { ParseFailureReason, ParseResult } from "./parse";
