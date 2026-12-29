import type {
  CredentialRecord,
  CredentialRepository,
  CredentialSwitch,
  CredentialWrite,
} from "./credential.repository";
import type { Provider } from "../connections.schemas";
import type { Pool, PoolClient } from "pg";

interface CredentialRow {
  id: string;
  platform_code: Provider;
  kind: string;
  status: CredentialRecord["status"];
  rotated_at: Date | null;
  created_at: Date;
  label: string | null;
  last_error_code: string | null;
  last_error_at: string | null;
}

const COLUMNS =
  "id, platform_code, kind, status, rotated_at, created_at, meta ->> 'label' AS label," +
  " meta ->> 'last_error_code' AS last_error_code, meta -> 'last_error' ->> 'at' AS last_error_at";

// The workers write this time as text inside meta; one that is no time is left out instead of failing the list.
function timeOf(text: string | null): Date | null {
  const time = text === null ? Number.NaN : Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time);
}

function toRecord(row: CredentialRow): CredentialRecord {
  return {
    id: row.id,
    provider: row.platform_code,
    kind: row.kind,
    label: row.label ?? "",
    status: row.status,
    lastErrorCode: row.last_error_code,
    lastErrorAt: timeOf(row.last_error_at),
    rotatedAt: row.rotated_at,
    createdAt: row.created_at,
  };
}

function metaOf(write: CredentialWrite): string {
  return JSON.stringify({ ...write.meta, label: write.label });
}

// An Ad Account seen again keeps its id, its is_tracked choice, currency and timezone: only the name and what the
// platform says about it follow the platform. It moves to this credential unless another active credential already owns
// it (first connection wins). An account not read as active or inactive keeps the status it had.
const UPSERT_ACCOUNTS = `
  INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, credential_id,
                           platform_status, platform_status_reason, status_checked_at)
  SELECT $1, a.external_id, a.name, a.currency, a.timezone, $2, a.status, a.reason, $8
  FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $9::text[])
    AS a(external_id, name, currency, timezone, status, reason)
  ON CONFLICT (platform_code, external_id) DO UPDATE
  SET name = EXCLUDED.name,
      platform_status = CASE WHEN EXCLUDED.platform_status = 'unknown'
        THEN ad_accounts.platform_status ELSE EXCLUDED.platform_status END,
      platform_status_reason = CASE WHEN EXCLUDED.platform_status = 'unknown'
        THEN ad_accounts.platform_status_reason ELSE EXCLUDED.platform_status_reason END,
      status_checked_at = EXCLUDED.status_checked_at,
      credential_id = CASE
        WHEN ad_accounts.credential_id IS NULL THEN EXCLUDED.credential_id
        WHEN ad_accounts.credential_id = EXCLUDED.credential_id THEN EXCLUDED.credential_id
        WHEN (SELECT status FROM credentials WHERE id = ad_accounts.credential_id) <> 'active'
          THEN EXCLUDED.credential_id
        ELSE ad_accounts.credential_id
      END`;

// An account this credential owned but no longer lists cannot be pulled with it: it is inactive until a credential
// lists it again.
const MARK_UNLISTED = `
  UPDATE ad_accounts
  SET platform_status = 'inactive', platform_status_reason = 'NOT_LISTED', status_checked_at = $4
  WHERE credential_id = $2 AND platform_code = $1 AND NOT (external_id = ANY($3::text[]))
    AND platform_status <> 'inactive'`;

async function upsertAccounts(client: PoolClient, credentialId: string, write: CredentialWrite): Promise<void> {
  if (write.accounts.length === 0) return;
  const externalIds = write.accounts.map((account) => account.externalId);
  await client.query(UPSERT_ACCOUNTS, [
    write.provider,
    credentialId,
    externalIds,
    write.accounts.map((account) => account.name),
    write.accounts.map((account) => account.currency),
    write.accounts.map((account) => account.timezone),
    write.accounts.map((account) => account.status ?? "unknown"),
    write.now,
    write.accounts.map((account) => account.statusReason ?? null),
  ]);
  await client.query(MARK_UNLISTED, [write.provider, credentialId, externalIds, write.now]);
}

export class PgCredentialRepository implements CredentialRepository {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<CredentialRecord[]> {
    const result = await this.pool.query<CredentialRow>(`SELECT ${COLUMNS} FROM credentials ORDER BY created_at, id`);
    return result.rows.map(toRecord);
  }

  async find(id: string): Promise<CredentialRecord | null> {
    const result = await this.pool.query<CredentialRow>(`SELECT ${COLUMNS} FROM credentials WHERE id = $1`, [id]);
    const row = result.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  create(write: CredentialWrite): Promise<CredentialRecord> {
    return this.inTransaction(async (client) => {
      const inserted = await client.query<CredentialRow>(
        `INSERT INTO credentials (platform_code, kind, secret_enc, meta)
         VALUES ($1, $2, $3, $4::jsonb) RETURNING ${COLUMNS}`,
        [write.provider, write.kind, write.secretEnc, metaOf(write)],
      );
      const row = inserted.rows[0];
      if (row === undefined) throw new Error("credential insert returned no row");
      await upsertAccounts(client, row.id, write);
      return toRecord(row);
    });
  }

  replace(id: string, write: CredentialWrite): Promise<CredentialRecord | null> {
    return this.inTransaction(async (client) => {
      const updated = await client.query<CredentialRow>(
        `UPDATE credentials
         SET kind = $2, secret_enc = $3, meta = $4::jsonb, status = 'active', rotated_at = $5
         WHERE id = $1 AND platform_code = $6
         RETURNING ${COLUMNS}`,
        [id, write.kind, write.secretEnc, metaOf(write), write.now, write.provider],
      );
      const row = updated.rows[0];
      if (row === undefined) return null;
      await upsertAccounts(client, row.id, write);
      return toRecord(row);
    });
  }

  async secretOf(id: string): Promise<string | null> {
    const found = await this.pool.query<{ secret_enc: string }>("SELECT secret_enc FROM credentials WHERE id = $1", [
      id,
    ]);
    return found.rows[0]?.secret_enc ?? null;
  }

  async setStatus(id: string, status: CredentialSwitch): Promise<CredentialRecord | null> {
    const updated = await this.pool.query<CredentialRow>(
      `UPDATE credentials
       SET status = $2, meta = CASE WHEN $2 = 'active' THEN meta - 'last_error_code' - 'last_error' ELSE meta END
       WHERE id = $1
       RETURNING ${COLUMNS}`,
      [id, status],
    );
    const row = updated.rows[0];
    return row === undefined ? null : toRecord(row);
  }

  remove(id: string): Promise<boolean> {
    return this.inTransaction(async (client) => {
      const locked = await client.query("SELECT 1 FROM credentials WHERE id = $1 FOR UPDATE", [id]);
      if (locked.rows.length === 0) return false;
      await client.query("UPDATE ad_accounts SET credential_id = NULL WHERE credential_id = $1", [id]);
      await client.query("DELETE FROM credentials WHERE id = $1", [id]);
      return true;
    });
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
