import { isCreativeAttribute, MAX_ATTRIBUTE_VALUE_LENGTH, NUMERIC_ATTRIBUTE, normalizeName } from "@adintel/shared";
import { Inject, Injectable } from "@nestjs/common";

import { attributeErrors } from "./attribute.errors";
import { CATALOG_REPOSITORY } from "./attributes.types";

import type { CatalogRepository, CatalogValue } from "./attributes.types";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

function checkedAttribute(attribute: string): CreativeAttribute {
  if (!isCreativeAttribute(attribute) || attribute === NUMERIC_ATTRIBUTE) {
    throw attributeErrors.valueInvalid(attribute, "NO_CATALOG");
  }
  return attribute;
}

function checkedValue(attribute: string, raw: string): string {
  const value = normalizeName(raw);
  if (value === "" || value.length > MAX_ATTRIBUTE_VALUE_LENGTH)
    throw attributeErrors.valueInvalid(attribute, "LENGTH");
  return value;
}

// The enum catalog of spec 7.7. Admin managed: values can be added and retired, never silently invented by a parser,
// a manual edit or the AI. hook_seconds is numeric and has no catalog.
@Injectable()
export class AttributeCatalogService {
  constructor(@Inject(CATALOG_REPOSITORY) private readonly repository: CatalogRepository) {}

  list(): Promise<CatalogValue[]> {
    return this.repository.listValues();
  }

  // Active values only: what a new Attribute may take.
  async activeCatalog(): Promise<AttributeCatalog> {
    const catalog: Partial<Record<CreativeAttribute, string[]>> = {};
    for (const entry of await this.repository.listValues()) {
      if (entry.status === "active") (catalog[entry.attribute] ??= []).push(entry.value);
    }
    return catalog;
  }

  async add(attribute: string, rawValue: string, userId: string): Promise<void> {
    const key = checkedAttribute(attribute);
    const value = checkedValue(attribute, rawValue);
    if (!(await this.repository.add(key, value, userId))) throw attributeErrors.catalogValueExists(attribute, value);
  }

  async retire(attribute: string, rawValue: string): Promise<boolean> {
    return this.repository.setStatus(checkedAttribute(attribute), checkedValue(attribute, rawValue), "retired");
  }

  async restore(attribute: string, rawValue: string): Promise<boolean> {
    return this.repository.setStatus(checkedAttribute(attribute), checkedValue(attribute, rawValue), "active");
  }
}
