import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { APP_REPOSITORY } from "./app.repository";
import { COHORT_AGE_VALUES, OS_VALUES } from "../../../openapi/contract/common.dto";
import { parseBody } from "../../iam/auth/auth.schemas";
import { connectionErrors } from "../connections.errors";
import { pageQuerySchema, parseId } from "../connections.schemas";
import { decodeOffset, encodeOffset } from "../offset-cursor";

import type { AppRecord, AppRepository, AppWrite, AppWriteResult } from "./app.repository";
import type { AppScope } from "../../iam/rbac/app-scope";

export interface AppView {
  id: string;
  store_id: string;
  os: AppRecord["os"];
  name: string;
  monetization: AppRecord["monetization"];
  cohort_primary_age: AppRecord["cohortPrimaryAge"];
  adjust_app_token: string | null;
  adjust_token_source: AppRecord["adjustTokenSource"];
  campaign_count: number;
  ad_accounts: AppAdAccountView[];
}

export interface AppAdAccountView {
  id: string;
  platform: string;
  external_id: string;
  name: string;
  is_tracked: boolean;
  campaign_count: number;
}

// The Store ID: a Google Play package (com.lutech.game) or an App Store number (6450000001).
const STORE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

const appInputSchema = z.object({
  store_id: z.string().trim().min(1).max(255).regex(STORE_ID_PATTERN),
  os: z.enum(OS_VALUES),
  name: z.string().trim().min(1).max(120),
  monetization: z.enum(["iaa", "iap", "sub", "hybrid"]),
  cohort_primary_age: z.enum(COHORT_AGE_VALUES).optional(),
});

function toView(record: AppRecord): AppView {
  return {
    id: record.id,
    store_id: record.storeId,
    os: record.os,
    name: record.name,
    monetization: record.monetization,
    cohort_primary_age: record.cohortPrimaryAge,
    adjust_app_token: record.adjustAppToken,
    adjust_token_source: record.adjustTokenSource,
    campaign_count: record.campaignCount,
    ad_accounts: record.adAccounts.map((account) => ({
      id: account.id,
      platform: account.platform,
      external_id: account.externalId,
      name: account.name,
      is_tracked: account.isTracked,
      campaign_count: account.campaignCount,
    })),
  };
}

function parseWrite(body: unknown): AppWrite {
  const input = parseBody(appInputSchema, body);
  return {
    storeId: input.store_id,
    os: input.os,
    name: input.name,
    monetization: input.monetization,
    cohortPrimaryAge: input.cohort_primary_age,
  };
}

function savedOrThrow(result: AppWriteResult): AppView {
  if (result.status === "missing") throw connectionErrors.appNotFound();
  if (result.status === "duplicate") throw connectionErrors.appExists();
  return toView(result.app);
}

@Injectable()
export class AppService {
  constructor(@Inject(APP_REPOSITORY) private readonly apps: AppRepository) {}

  async list(rawQuery: unknown, scope: AppScope): Promise<{ items: AppView[]; next_cursor: string | null }> {
    const query = parseBody(pageQuerySchema, rawQuery);
    const offset = decodeOffset(query.cursor);
    const rows = await this.apps.list(scope, offset, query.limit + 1);
    return {
      items: rows.slice(0, query.limit).map(toView),
      next_cursor: rows.length > query.limit ? encodeOffset(offset + query.limit) : null,
    };
  }

  async create(body: unknown): Promise<AppView> {
    return savedOrThrow(await this.apps.create(parseWrite(body)));
  }

  async update(id: string, body: unknown, scope: AppScope): Promise<AppView> {
    const appId = parseId(id, "id");
    const write = parseWrite(body);
    if (!scope.allows(appId)) throw connectionErrors.appNotFound();
    return savedOrThrow(await this.apps.update(appId, write));
  }
}
