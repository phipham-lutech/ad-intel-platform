import type { CreativeDetail } from "../../../openapi/contract/evaluation.dto";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { AttributeCatalog, AttributeSource, CreativeAttribute, NamingConventionSpec } from "@adintel/shared";

export const ATTRIBUTE_REPOSITORY = Symbol("ATTRIBUTE_REPOSITORY");
export const NAMING_REPOSITORY = Symbol("NAMING_REPOSITORY");
export const CATALOG_REPOSITORY = Symbol("CATALOG_REPOSITORY");
export const CREATIVE_DETAIL_READER = Symbol("CREATIVE_DETAIL_READER");

export interface EffectiveAttribute {
  attribute: CreativeAttribute;
  value: string;
  source: AttributeSource;
  confidence: string;
}

export interface AttributeEntry {
  attribute: CreativeAttribute;
  value: string;
}

export type NamingStatus = "draft" | "active" | "retired";

export interface NamingConventionRecord {
  id: string;
  adAccountId: string;
  version: number;
  spec: NamingConventionSpec;
  status: NamingStatus;
  createdAt: Date;
}

export interface NamingContext {
  displayName: string;
  conventions: { id: string; spec: NamingConventionSpec }[];
}

export interface QueueItem {
  creativeId: string;
  displayName: string;
}

export interface QueueFilter {
  adAccountId?: string;
  afterId?: string;
  limit: number;
  // Queue run of a new convention version: creatives without naming rows, even if they carry AI or other rows.
  withoutNaming?: boolean;
}

export interface AttributeRepository {
  creativeVisible(creativeId: string, scope: AppScope): Promise<boolean>;
  listEffective(creativeId: string): Promise<EffectiveAttribute[]>;
  upsertManual(creativeId: string, entries: readonly AttributeEntry[], userId: string): Promise<void>;
  hasNamingAttributes(creativeId: string): Promise<boolean>;
  namingContext(creativeId: string): Promise<NamingContext | null>;
  // Atomically: writes the rows only when the creative has no naming row yet, so concurrent runs never mix two
  // versions on one creative. False when another version got there first and nothing was written.
  writeNaming(creativeId: string, versionId: string, entries: readonly AttributeEntry[]): Promise<boolean>;
  listUnattributed(filter: QueueFilter): Promise<QueueItem[]>;
}

export interface NamingRepository {
  list(adAccountId?: string): Promise<NamingConventionRecord[]>;
  get(id: string): Promise<NamingConventionRecord | null>;
  // Writes version N+1 as active and retires the previous active version. Null when the Ad Account does not exist.
  createVersion(
    adAccountId: string,
    spec: NamingConventionSpec,
    userId: string,
  ): Promise<NamingConventionRecord | null>;
}

export interface CatalogValue {
  attribute: CreativeAttribute;
  value: string;
  status: "active" | "retired";
}

export interface CatalogRepository {
  listValues(): Promise<CatalogValue[]>;
  // False when the value already exists.
  add(attribute: CreativeAttribute, value: string, userId: string): Promise<boolean>;
  setStatus(attribute: CreativeAttribute, value: string, status: "active" | "retired"): Promise<boolean>;
}

// Contract DTO classes carry decorators; handlers and readers return plain objects of the same shape.
export type Plain<T> = T extends readonly (infer U)[]
  ? Plain<U>[]
  : T extends object
    ? { [K in keyof T]: Plain<T[K]> }
    : T;

// Who reads, and the from/to of the figures as the request gave them (validated by the reader).
export interface CreativeDetailView {
  scope: AppScope;
  query: unknown;
}

export interface CreativeDetailReader {
  read(creativeId: string, view: CreativeDetailView): Promise<Plain<CreativeDetail> | null>;
}

export type NamingOutcome =
  | { status: "assigned"; versionId: string; attributes: AttributeEntry[] }
  | { status: "already_parsed" }
  | { status: "queued" }
  | { status: "not_found" };

export type { AttributeCatalog };
