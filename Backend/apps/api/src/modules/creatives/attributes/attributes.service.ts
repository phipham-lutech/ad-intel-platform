import { parseCreativeName, normalizeName, resolveAttributeValue, isCreativeAttribute } from "@adintel/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { attributeErrors } from "./attribute.errors";
import { manualAttributesSchema, uuidSchema } from "./attributes.schemas";
import { ATTRIBUTE_REPOSITORY } from "./attributes.types";
import { AttributeCatalogService } from "./catalog.service";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";

import type {
  AttributeEntry,
  AttributeRepository,
  EffectiveAttribute,
  NamingOutcome,
  QueueFilter,
  QueueItem,
} from "./attributes.types";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { AttributeCatalog } from "@adintel/shared";

export interface ManualActor {
  userId: string;
  appScope: AppScope;
}

export interface ManualResult {
  before: EffectiveAttribute[];
  after: EffectiveAttribute[];
}

export interface QueueRun {
  scanned: number;
  assigned: number;
  queued: number;
}

const QUEUE_PAGE = 200;
const QUEUE_DEFAULT_LIMIT = 1000;

@Injectable()
export class AttributesService {
  private readonly logger = new Logger(AttributesService.name);

  constructor(
    @Inject(ATTRIBUTE_REPOSITORY) private readonly repository: AttributeRepository,
    private readonly catalog: AttributeCatalogService,
  ) {}

  effective(creativeId: string): Promise<EffectiveAttribute[]> {
    return this.repository.listEffective(creativeId);
  }

  // A Creative outside the caller's App Scope answers the same CREATIVE_NOT_FOUND as one that does not exist.
  async assertVisible(creativeId: string, scope: AppScope): Promise<void> {
    if (!uuidSchema.safeParse(creativeId).success || !(await this.repository.creativeVisible(creativeId, scope))) {
      throw attributeErrors.creativeNotFound();
    }
  }

  // PUT creatives/:id/attributes. Writes source "manual", which wins over every other source in the effective view.
  // Nothing is written unless every entry is valid.
  async updateManual(creativeId: string, rawBody: unknown, actor: ManualActor): Promise<ManualResult> {
    await this.assertVisible(creativeId, actor.appScope);
    const body = parseBody(manualAttributesSchema, rawBody);
    const catalog = await this.catalog.activeCatalog();
    const seen = new Set<string>();
    const entries: AttributeEntry[] = body.attributes.map((item, index) => {
      if (!isCreativeAttribute(item.attribute) || seen.has(item.attribute)) {
        throw authErrors.validation(`attributes.${String(index)}.attribute`);
      }
      seen.add(item.attribute);
      const result = resolveAttributeValue(item.attribute, normalizeName(item.value), catalog);
      if (result.ok) return { attribute: item.attribute, value: result.value };
      if (result.reason === "VALUE_NOT_IN_CATALOG") {
        throw attributeErrors.valueNotInCatalog(item.attribute, normalizeName(item.value));
      }
      throw attributeErrors.valueInvalid(item.attribute, result.reason);
    });
    const before = await this.repository.listEffective(creativeId);
    await this.repository.upsertManual(creativeId, entries, actor.userId);
    return { before, after: await this.repository.listEffective(creativeId) };
  }

  // Splits the creative name with the active Naming Convention of each linked Ad Account. The first convention that
  // matches wins and its version is recorded. A creative that already carries naming Attributes is left alone, so a
  // new convention version never rewrites what an older version produced. A name that matches nothing writes nothing:
  // the creative stays in the "no Attribute yet" queue.
  async applyNaming(creativeId: string, activeCatalog?: AttributeCatalog): Promise<NamingOutcome> {
    if (!uuidSchema.safeParse(creativeId).success) return { status: "not_found" };
    const context = await this.repository.namingContext(creativeId);
    if (context === null) return { status: "not_found" };
    if (await this.repository.hasNamingAttributes(creativeId)) return { status: "already_parsed" };
    const catalog = activeCatalog ?? (await this.catalog.activeCatalog());
    for (const convention of context.conventions) {
      const result = parseCreativeName(convention.spec, context.displayName, catalog);
      if (!result.matched) continue;
      const entries = Object.entries(result.attributes).flatMap(([attribute, value]) =>
        isCreativeAttribute(attribute) ? [{ attribute, value }] : [],
      );
      if (!(await this.repository.writeNaming(creativeId, convention.id, entries))) return { status: "already_parsed" };
      return { status: "assigned", versionId: convention.id, attributes: entries };
    }
    return { status: "queued" };
  }

  // The "no Attribute yet" queue: creatives with no Attribute from any source.
  listQueue(filter: QueueFilter): Promise<QueueItem[]> {
    return this.repository.listUnattributed(filter);
  }

  async processQueue(options: { adAccountId?: string; limit?: number } = {}): Promise<QueueRun> {
    const limit = options.limit ?? QUEUE_DEFAULT_LIMIT;
    const run: QueueRun = { scanned: 0, assigned: 0, queued: 0 };
    let afterId: string | undefined;
    const catalog = await this.catalog.activeCatalog();
    while (run.scanned < limit) {
      const filter: QueueFilter = { limit: Math.min(QUEUE_PAGE, limit - run.scanned), withoutNaming: true };
      if (options.adAccountId !== undefined) filter.adAccountId = options.adAccountId;
      if (afterId !== undefined) filter.afterId = afterId;
      const page = await this.repository.listUnattributed(filter);
      if (page.length === 0) break;
      for (const item of page) {
        run.scanned += 1;
        try {
          const outcome = await this.applyNaming(item.creativeId, catalog);
          if (outcome.status === "assigned") run.assigned += 1;
          else run.queued += 1;
        } catch (error) {
          run.queued += 1;
          this.logger.error(`naming failed for creative ${item.creativeId}: ${String(error)}`);
        }
      }
      afterId = page[page.length - 1]?.creativeId;
    }
    return run;
  }
}
