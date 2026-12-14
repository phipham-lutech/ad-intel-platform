import { checkConvention, parseCreativeName } from "@adintel/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { attributeErrors } from "./attribute.errors";
import { namingInputSchema, namingPreviewSchema, namingQuerySchema, uuidSchema } from "./attributes.schemas";
import { AttributesService } from "./attributes.service";
import { NAMING_REPOSITORY } from "./attributes.types";
import { AttributeCatalogService } from "./catalog.service";
import { parseBody } from "../../iam/auth/auth.schemas";

import type { NamingConventionRecord, NamingRepository } from "./attributes.types";

export interface NamingConventionBody {
  id: string;
  ad_account_id: string;
  version: number;
  separator: string;
  fields: { attribute: string; position: number }[];
  status: "draft" | "active" | "retired";
  created_at: string;
}

export interface NamingPreviewBody {
  matched: boolean;
  attributes: Record<string, string>;
}

function toBody(record: NamingConventionRecord): NamingConventionBody {
  return {
    id: record.id,
    ad_account_id: record.adAccountId,
    version: record.version,
    separator: record.spec.separator,
    fields: record.spec.fields.map((field) => ({ attribute: field.attribute, position: field.position })),
    status: record.status,
    created_at: record.createdAt.toISOString(),
  };
}

@Injectable()
export class NamingService {
  private readonly logger = new Logger(NamingService.name);

  constructor(
    @Inject(NAMING_REPOSITORY) private readonly repository: NamingRepository,
    private readonly catalog: AttributeCatalogService,
    private readonly attributes: AttributesService,
  ) {}

  async list(adAccountId?: string): Promise<NamingConventionBody[]> {
    const query = parseBody(namingQuerySchema, adAccountId === undefined ? {} : { ad_account_id: adAccountId });
    return (await this.repository.list(query.ad_account_id)).map(toBody);
  }

  // Always writes a new version (N+1) and retires the previous active one; an existing version is never edited. The
  // new version only takes effect for creatives that have no naming Attribute yet, including the queue.
  async create(rawInput: unknown, userId: string): Promise<NamingConventionBody> {
    const input = parseBody(namingInputSchema, rawInput);
    const checked = checkConvention(input);
    if (!checked.ok) {
      const issue = checked.issues[0];
      throw attributeErrors.namingInvalid(issue?.code ?? "INVALID", issue?.field);
    }
    const record = await this.repository.createVersion(input.ad_account_id, checked.spec, userId);
    if (record === null) throw attributeErrors.adAccountNotFound();
    try {
      await this.attributes.processQueue({ adAccountId: input.ad_account_id });
    } catch (error) {
      this.logger.error(`queue run after naming version ${record.id} failed: ${String(error)}`);
    }
    return toBody(record);
  }

  async preview(id: string, rawBody: unknown): Promise<NamingPreviewBody> {
    const body = parseBody(namingPreviewSchema, rawBody);
    const record = uuidSchema.safeParse(id).success ? await this.repository.get(id) : null;
    if (record === null) throw attributeErrors.namingNotFound();
    const result = parseCreativeName(record.spec, body.name, await this.catalog.activeCatalog());
    return result.matched
      ? { matched: true, attributes: Object.fromEntries(Object.entries(result.attributes)) }
      : { matched: false, attributes: {} };
  }
}
