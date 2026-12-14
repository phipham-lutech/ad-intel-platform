import { isCreativeAttribute } from "./attributes";

import type { CreativeAttribute } from "./attributes";

export interface NamingField {
  attribute: CreativeAttribute;
  position: number;
}

export interface NamingConventionSpec {
  separator: string;
  fields: readonly NamingField[];
}

export type ConventionIssueCode =
  "SEPARATOR" | "NO_FIELDS" | "UNKNOWN_ATTRIBUTE" | "POSITION" | "DUPLICATE_ATTRIBUTE" | "DUPLICATE_POSITION";

export interface ConventionIssue {
  code: ConventionIssueCode;
  field?: number;
}

const MAX_SEPARATOR_LENGTH = 8;
const MAX_POSITION = 63;

export function validateConvention(spec: {
  separator: string;
  fields: readonly { attribute: string; position: number }[];
}): ConventionIssue[] {
  const issues: ConventionIssue[] = [];
  if (spec.separator === "" || spec.separator.length > MAX_SEPARATOR_LENGTH) issues.push({ code: "SEPARATOR" });
  if (spec.fields.length === 0) issues.push({ code: "NO_FIELDS" });
  const attributes = new Set<string>();
  const positions = new Set<number>();
  spec.fields.forEach((field, index) => {
    if (!isCreativeAttribute(field.attribute)) issues.push({ code: "UNKNOWN_ATTRIBUTE", field: index });
    else if (attributes.has(field.attribute)) issues.push({ code: "DUPLICATE_ATTRIBUTE", field: index });
    attributes.add(field.attribute);
    if (!Number.isInteger(field.position) || field.position < 0 || field.position > MAX_POSITION) {
      issues.push({ code: "POSITION", field: index });
    } else if (positions.has(field.position)) issues.push({ code: "DUPLICATE_POSITION", field: index });
    positions.add(field.position);
  });
  return issues;
}

export type ConventionCheck = { ok: true; spec: NamingConventionSpec } | { ok: false; issues: ConventionIssue[] };

// Validates an untyped convention and returns it typed, so callers never cast attribute names.
export function checkConvention(input: {
  separator: string;
  fields: readonly { attribute: string; position: number }[];
}): ConventionCheck {
  const issues = validateConvention(input);
  if (issues.length > 0) return { ok: false, issues };
  const fields = input.fields.flatMap((field) =>
    isCreativeAttribute(field.attribute) ? [{ attribute: field.attribute, position: field.position }] : [],
  );
  return { ok: true, spec: { separator: input.separator, fields } };
}
