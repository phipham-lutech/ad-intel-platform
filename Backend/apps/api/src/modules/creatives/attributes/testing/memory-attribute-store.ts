import { randomUUID } from "node:crypto";

import { sourcePriority } from "@adintel/shared";

import type { AppScope } from "../../../iam/rbac/app-scope";
import type {
  AttributeEntry,
  AttributeRepository,
  CatalogRepository,
  CatalogValue,
  EffectiveAttribute,
  NamingConventionRecord,
  NamingContext,
  NamingRepository,
  QueueFilter,
  QueueItem,
} from "../attributes.types";
import type { AttributeSource, CreativeAttribute, NamingConventionSpec } from "@adintel/shared";

export interface MemoryCreative {
  id: string;
  displayName: string;
  adAccountIds: string[];
  appIds: (string | null)[];
}

interface StoredAttribute {
  creativeId: string;
  attribute: CreativeAttribute;
  source: AttributeSource;
  value: string;
  confidence: string;
  namingVersionId: string | null;
  decidedBy: string | null;
}

const DEFAULT_CATALOG: Record<string, string[]> = {
  format: ["ugc", "motion"],
  hook_type: ["question", "shock", "câu hỏi"],
  aspect_ratio: ["9x16", "1x1"],
  concept: ["before_after"],
};

export class MemoryAttributeStore implements AttributeRepository, NamingRepository, CatalogRepository {
  readonly creatives = new Map<string, MemoryCreative>();
  readonly attributes: StoredAttribute[] = [];
  readonly conventions: NamingConventionRecord[] = [];
  readonly adAccounts = new Set<string>();
  readonly catalog: CatalogValue[] = Object.entries(DEFAULT_CATALOG).flatMap(([attribute, values]) =>
    values.map((value) => ({ attribute: attribute as CreativeAttribute, value, status: "active" as const })),
  );

  addCreative(creative: MemoryCreative): void {
    this.creatives.set(creative.id, creative);
    for (const account of creative.adAccountIds) this.adAccounts.add(account);
  }

  creativeVisible(creativeId: string, scope: AppScope): Promise<boolean> {
    const creative = this.creatives.get(creativeId);
    if (creative === undefined) return Promise.resolve(false);
    return Promise.resolve(scope.isAll || creative.appIds.some((appId) => scope.allows(appId)));
  }

  listEffective(creativeId: string): Promise<EffectiveAttribute[]> {
    const best = new Map<CreativeAttribute, StoredAttribute>();
    for (const row of this.attributes.filter((candidate) => candidate.creativeId === creativeId)) {
      const current = best.get(row.attribute);
      if (current === undefined || sourcePriority(row.source) < sourcePriority(current.source)) {
        best.set(row.attribute, row);
      }
    }
    return Promise.resolve(
      [...best.values()].map(({ attribute, value, source, confidence }) => ({ attribute, value, source, confidence })),
    );
  }

  upsertManual(creativeId: string, entries: readonly AttributeEntry[], userId: string): Promise<void> {
    for (const entry of entries) {
      const existing = this.attributes.find(
        (row) => row.creativeId === creativeId && row.attribute === entry.attribute && row.source === "manual",
      );
      if (existing === undefined) {
        this.attributes.push({
          creativeId,
          ...entry,
          source: "manual",
          confidence: "1.000",
          namingVersionId: null,
          decidedBy: userId,
        });
      } else {
        existing.value = entry.value;
        existing.decidedBy = userId;
      }
    }
    return Promise.resolve();
  }

  hasNamingAttributes(creativeId: string): Promise<boolean> {
    return Promise.resolve(this.attributes.some((row) => row.creativeId === creativeId && row.source === "naming"));
  }

  namingContext(creativeId: string): Promise<NamingContext | null> {
    const creative = this.creatives.get(creativeId);
    if (creative === undefined) return Promise.resolve(null);
    const conventions = this.conventions
      .filter((row) => row.status === "active" && creative.adAccountIds.includes(row.adAccountId))
      .map((row) => ({ id: row.id, spec: row.spec }));
    return Promise.resolve({ displayName: creative.displayName, conventions });
  }

  writeNaming(creativeId: string, versionId: string, entries: readonly AttributeEntry[]): Promise<boolean> {
    if (this.attributes.some((row) => row.creativeId === creativeId && row.source === "naming")) {
      return Promise.resolve(false);
    }
    for (const entry of entries) {
      this.attributes.push({
        creativeId,
        ...entry,
        source: "naming",
        confidence: "1.000",
        namingVersionId: versionId,
        decidedBy: null,
      });
    }
    return Promise.resolve(true);
  }

  listUnattributed(filter: QueueFilter): Promise<QueueItem[]> {
    const items = [...this.creatives.values()]
      .filter(
        (creative) =>
          !this.attributes.some(
            (row) => row.creativeId === creative.id && (filter.withoutNaming !== true || row.source === "naming"),
          ),
      )
      .filter((creative) => filter.adAccountId === undefined || creative.adAccountIds.includes(filter.adAccountId))
      .filter((creative) => filter.afterId === undefined || creative.id > filter.afterId)
      .sort((left, right) => (left.id < right.id ? -1 : 1))
      .slice(0, filter.limit)
      .map((creative) => ({ creativeId: creative.id, displayName: creative.displayName }));
    return Promise.resolve(items);
  }

  list(adAccountId?: string): Promise<NamingConventionRecord[]> {
    return Promise.resolve(
      this.conventions
        .filter((row) => adAccountId === undefined || row.adAccountId === adAccountId)
        .sort((left, right) => right.version - left.version),
    );
  }

  get(id: string): Promise<NamingConventionRecord | null> {
    return Promise.resolve(this.conventions.find((row) => row.id === id) ?? null);
  }

  createVersion(adAccountId: string, spec: NamingConventionSpec): Promise<NamingConventionRecord | null> {
    if (!this.adAccounts.has(adAccountId)) return Promise.resolve(null);
    const mine = this.conventions.filter((row) => row.adAccountId === adAccountId);
    for (const row of mine) if (row.status === "active") row.status = "retired";
    const record: NamingConventionRecord = {
      id: randomUUID(),
      adAccountId,
      version: mine.reduce((max, row) => Math.max(max, row.version), 0) + 1,
      spec: structuredClone(spec),
      status: "active",
      createdAt: new Date(),
    };
    this.conventions.push(record);
    return Promise.resolve(record);
  }

  addConvention(adAccountId: string, spec: NamingConventionSpec): NamingConventionRecord {
    this.adAccounts.add(adAccountId);
    const mine = this.conventions.filter((row) => row.adAccountId === adAccountId);
    for (const row of mine) if (row.status === "active") row.status = "retired";
    const record: NamingConventionRecord = {
      id: randomUUID(),
      adAccountId,
      version: mine.length + 1,
      spec: structuredClone(spec),
      status: "active",
      createdAt: new Date(),
    };
    this.conventions.push(record);
    return record;
  }

  // CatalogRepository
  listValues(): Promise<CatalogValue[]> {
    return Promise.resolve(this.catalog.map((entry) => ({ ...entry })));
  }

  add(attribute: CreativeAttribute, value: string): Promise<boolean> {
    if (this.catalog.some((entry) => entry.attribute === attribute && entry.value === value)) {
      return Promise.resolve(false);
    }
    this.catalog.push({ attribute, value, status: "active" });
    return Promise.resolve(true);
  }

  setStatus(attribute: CreativeAttribute, value: string, status: "active" | "retired"): Promise<boolean> {
    const entry = this.catalog.find((candidate) => candidate.attribute === attribute && candidate.value === value);
    if (entry === undefined) return Promise.resolve(false);
    entry.status = status;
    return Promise.resolve(true);
  }
}
