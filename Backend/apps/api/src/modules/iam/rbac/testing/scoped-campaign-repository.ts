import { scopedQuery } from "../scoped-query";

import type { AppScope } from "../app-scope";
import type { Queryable } from "../scoped-query";

export interface CampaignSummary {
  id: string;
  name: string;
  appId: string | null;
}

interface CampaignRow {
  id: string;
  name: string;
  app_id: string | null;
}

function toSummary(row: CampaignRow): CampaignSummary {
  return { id: row.id, name: row.name, appId: row.app_id };
}

// Reference shape for a repository that serves App data: every method takes the caller's AppScope first.
export class ScopedCampaignRepository {
  constructor(private readonly db: Queryable) {}

  async list(scope: AppScope): Promise<CampaignSummary[]> {
    const rows = await scopedQuery<CampaignRow>(
      this.db,
      scope,
      "c.app_id",
      "SELECT c.id, c.name, c.app_id FROM campaigns c WHERE {app_scope} ORDER BY c.name",
    );
    return rows.map(toSummary);
  }

  async find(scope: AppScope, campaignId: string): Promise<CampaignSummary | null> {
    const rows = await scopedQuery<CampaignRow>(
      this.db,
      scope,
      "c.app_id",
      "SELECT c.id, c.name, c.app_id FROM campaigns c WHERE c.id = $1 AND {app_scope}",
      [campaignId],
    );
    const row = rows[0];
    return row ? toSummary(row) : null;
  }
}
