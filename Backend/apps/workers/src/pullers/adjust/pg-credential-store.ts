import { z } from "zod";

import type { AdjustCredentialStore } from "./ports";
import type { Pool } from "pg";

interface CredentialRow {
  id: string;
  secret_enc: string;
}

const ACTIVE_SQL = `
SELECT id, secret_enc
  FROM credentials
 WHERE platform_code = 'adjust' AND status = 'active'
 ORDER BY COALESCE(rotated_at, created_at) DESC
 LIMIT 1`;

// The status guard keeps an admin's disabled credential disabled and makes the update safe to repeat. The connections
// screen reads last_error_code.
const REJECTED_SQL = `
UPDATE credentials
   SET status = 'error',
       meta = meta || jsonb_build_object('last_error', $2::jsonb, 'last_error_code', $3::text)
 WHERE id = $1 AND platform_code = 'adjust' AND status = 'active'`;

const secretSchema = z.object({ api_token: z.string().min(1) });

// The Adjust API token the api stored for FR-CON-02, encrypted as {"api_token": ...}. A secret that cannot be read
// counts as no credential, so the ticks skip instead of failing; neither the text nor a parse issue is logged.
export class PgAdjustCredentialStore implements AdjustCredentialStore {
  private servedId: string | null = null;

  constructor(
    private readonly pool: Pick<Pool, "query">,
    private readonly decrypt: (stored: string) => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async activeToken(): Promise<string | null> {
    const result = await this.pool.query<CredentialRow>(ACTIVE_SQL);
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    const token = this.open(row.secret_enc);
    if (token === null) {
      return null;
    }
    this.servedId = row.id;
    return token;
  }

  async markRejected(reason: string): Promise<void> {
    if (this.servedId === null) {
      return;
    }
    const lastError = { at: this.now().toISOString(), code: reason };
    await this.pool.query(REJECTED_SQL, [this.servedId, JSON.stringify(lastError), reason]);
  }

  private open(secretEnc: string): string | null {
    try {
      const parsed = secretSchema.safeParse(JSON.parse(this.decrypt(secretEnc)));
      return parsed.success ? parsed.data.api_token : null;
    } catch {
      return null;
    }
  }
}
