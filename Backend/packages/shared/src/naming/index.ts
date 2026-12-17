export {
  ATTRIBUTE_SOURCES,
  CREATIVE_ATTRIBUTES,
  MAX_ATTRIBUTE_VALUE_LENGTH,
  NUMERIC_ATTRIBUTE,
  isCreativeAttribute,
  sourcePriority,
} from "./attributes";
export type { AttributeCatalog, AttributeSource, CreativeAttribute } from "./attributes";
export { checkConvention, validateConvention } from "./convention";
export type {
  ConventionCheck,
  ConventionIssue,
  ConventionIssueCode,
  NamingConventionSpec,
  NamingField,
} from "./convention";
export { normalizeName, stripCopySuffix, valueKey } from "./normalize";
export { aspectRatioFromName, parseCreativeName, resolveAttributeValue } from "./parse";
export type { ParseFailureReason, ParseResult, ValueResult } from "./parse";
