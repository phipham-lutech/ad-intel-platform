import type { AttributeBasis, AttributeEvidence, AttributeSource } from "@adintel/shared";

// The effective Attributes of one Creative ($1) with what an ai value was read from: basis and evidence live on the
// creative_attributes row of the winning source, which the view does not carry.
export const DETAIL_ATTRIBUTES_SQL = `
  SELECT e.attribute, e.value, e.source, e.confidence::text AS confidence, ca.basis, ca.evidence
  FROM creative_attributes_effective e
  JOIN creative_attributes ca ON ca.creative_id = e.creative_id AND ca.attribute = e.attribute AND ca.source = e.source
  WHERE e.creative_id = $1::uuid
  ORDER BY e.attribute`;

export interface DetailAttributeRow<A extends string = string> {
  attribute: A;
  value: string;
  source: AttributeSource;
  confidence: string;
  basis: AttributeBasis | null;
  evidence: unknown;
}

export interface DetailAttribute<A extends string = string> {
  attribute: A;
  value: string;
  source: AttributeSource;
  confidence: string;
  basis: AttributeBasis | null;
  evidence: AttributeEvidence[] | null;
}

function evidenceOf(value: unknown): AttributeEvidence[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((item: unknown): AttributeEvidence[] => {
    if (typeof item !== "object" || item === null) return [];
    const { at_ms: at, quote } = item as Record<string, unknown>;
    if (typeof quote !== "string" || quote === "") return [];
    return [{ at_ms: typeof at === "number" && Number.isInteger(at) && at >= 0 ? at : null, quote }];
  });
}

// basis and evidence only ever describe an ai value; a jsonb item that is not {at_ms, quote} is left out.
export function toDetailAttribute<A extends string>(row: DetailAttributeRow<A>): DetailAttribute<A> {
  const ai = row.source === "ai";
  return {
    attribute: row.attribute,
    value: row.value,
    source: row.source,
    confidence: row.confidence,
    basis: ai ? row.basis : null,
    evidence: ai ? evidenceOf(row.evidence) : null,
  };
}
