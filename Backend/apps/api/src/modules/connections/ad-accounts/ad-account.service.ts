import { Inject, Injectable } from "@nestjs/common";

import { AD_ACCOUNT_REPOSITORY } from "./ad-account.repository";
import { authErrors } from "../../iam/auth/auth.errors";
import { parseBody } from "../../iam/auth/auth.schemas";
import { connectionErrors } from "../connections.errors";
import { adAccountBulkTrackSchema, adAccountListSchema, adAccountUpdateSchema, parseId } from "../connections.schemas";

import type { AdAccountRecord, AdAccountRepository } from "./ad-account.repository";

export interface AdAccountView {
  id: string;
  platform: string;
  external_id: string;
  name: string;
  currency: string;
  timezone: string;
  is_tracked: boolean;
  credential_id: string | null;
  last_seen_spend_at: string | null;
  platform_status: "active" | "inactive" | "unknown";
  platform_status_reason: string | null;
  status_checked_at: string | null;
}

export interface AdAccountPageView {
  items: AdAccountView[];
  next_cursor: string | null;
  total: number;
}

export function toAdAccountView(record: AdAccountRecord): AdAccountView {
  return {
    id: record.id,
    platform: record.platform,
    external_id: record.externalId,
    name: record.name,
    currency: record.currency,
    timezone: record.timezone,
    is_tracked: record.isTracked,
    credential_id: record.credentialId,
    last_seen_spend_at: record.lastSeenSpendAt === null ? null : record.lastSeenSpendAt.toISOString(),
    platform_status: record.platformStatus,
    platform_status_reason: record.platformStatusReason,
    status_checked_at: record.statusCheckedAt === null ? null : record.statusCheckedAt.toISOString(),
  };
}

// The cursor only carries an offset: the list is a few hundred rows, and the order has no single unique sort key.
function offsetOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const decoded = Number(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!Number.isInteger(decoded) || decoded < 0 || encodeCursor(decoded) !== cursor) {
    throw authErrors.validation("cursor");
  }
  return decoded;
}

function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64url");
}

@Injectable()
export class AdAccountService {
  constructor(@Inject(AD_ACCOUNT_REPOSITORY) private readonly accounts: AdAccountRepository) {}

  async list(rawQuery: unknown): Promise<AdAccountPageView> {
    const query = parseBody(adAccountListSchema, rawQuery);
    const offset = offsetOf(query.cursor);
    const filter = { platform: query.platform, isTracked: query.is_tracked, search: query.q };
    const [rows, total] = await Promise.all([
      this.accounts.list({ ...filter, offset, limit: query.limit + 1 }),
      this.accounts.count(filter),
    ]);
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toAdAccountView),
      next_cursor: rows.length > query.limit ? encodeCursor(offset + query.limit) : null,
      total,
    };
  }

  async setTrackedMany(body: unknown): Promise<{ updated: number }> {
    const input = parseBody(adAccountBulkTrackSchema, body);
    const updated = await this.accounts.setTrackedMany(
      { platform: input.platform, isTracked: input.current_is_tracked, search: input.q },
      input.is_tracked,
    );
    return { updated };
  }

  async setTracked(id: string, body: unknown): Promise<AdAccountView> {
    const accountId = parseId(id, "id");
    const input = parseBody(adAccountUpdateSchema, body);
    const updated = await this.accounts.setTracked(accountId, input.is_tracked);
    if (updated === null) throw connectionErrors.adAccountNotFound();
    return toAdAccountView(updated);
  }
}
