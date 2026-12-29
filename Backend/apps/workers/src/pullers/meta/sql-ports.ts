import { z } from "zod";

import { CredentialUnreadableError } from "./ports";

import type {
  CredentialFailure,
  FxRateLookup,
  MetaAccountDirectory,
  MetaAdAccount,
  MetaCredentialLookup,
  MetaCredentialSource,
  PendingWatermark,
  SqlExecutor,
  UnlistedCampaignSource,
  WatermarkStore,
} from "./ports";

const ACCOUNT_SQL = `
SELECT id::text AS id, external_id, currency, timezone, (is_tracked AND platform_status <> 'inactive') AS is_tracked,
       credential_id::text AS credential_id
FROM ad_accounts
WHERE platform_code = 'meta' AND external_id = $1`;

const accountRowSchema = z.object({
  id: z.string(),
  external_id: z.string(),
  currency: z.string(),
  timezone: z.string(),
  is_tracked: z.boolean(),
  credential_id: z.string().nullable(),
});

export class SqlAccountDirectory implements MetaAccountDirectory {
  constructor(private readonly executor: SqlExecutor) {}

  async find(externalId: string): Promise<MetaAdAccount | null> {
    const result = await this.executor.query(ACCOUNT_SQL, [externalId]);
    const row = result.rows[0];
    if (row === undefined) {
      return null;
    }
    const parsed = accountRowSchema.parse(row);
    return {
      id: parsed.id,
      externalId: parsed.external_id,
      currency: parsed.currency,
      timezone: parsed.timezone,
      isTracked: parsed.is_tracked,
      credentialId: parsed.credential_id,
    };
  }
}

// Placeholders carry the status 'unknown' until a structure payload lists them (data-core structure_store).
const UNLISTED_SQL = `
  SELECT external_id FROM campaigns
  WHERE ad_account_id = $1 AND platform_code = 'meta' AND status = 'unknown'
  ORDER BY external_id LIMIT $2`;

export class SqlUnlistedCampaigns implements UnlistedCampaignSource {
  constructor(private readonly executor: SqlExecutor) {}

  async find(adAccountId: string, limit: number): Promise<string[]> {
    const result = await this.executor.query(UNLISTED_SQL, [adAccountId, limit]);
    return result.rows.map((row) => z.string().parse(row.external_id));
  }
}

const CREDENTIAL_SQL = "SELECT status, secret_enc, meta FROM credentials WHERE id = $1 AND platform_code = 'meta'";

const SECRET_UNREADABLE = "SECRET_UNREADABLE";

// A failed credential keeps its row; the connections screen shows status error and last_error_code, and last_error
// keeps the whole Meta error reference. The status guard makes the update safe to repeat and keeps an admin's disabled
// credential disabled. The secret Meta refused is compared when it is known, so a pull that started before an admin
// entered a new secret cannot stop the new one.
const CREDENTIAL_FAILED_SQL = `
UPDATE credentials
SET status = 'error', meta = meta || jsonb_build_object('last_error', $2::jsonb, 'last_error_code', $3::text)
WHERE id = $1 AND platform_code = 'meta' AND status = 'active' AND ($4::text IS NULL OR secret_enc = $4)`;

const credentialRowSchema = z.object({
  status: z.enum(["active", "error", "disabled"]),
  secret_enc: z.string(),
  meta: z.record(z.string(), z.unknown()),
});

// What the credential holds once decrypted, as the api's Meta connector (CON-002) stores it: secret_enc decrypts to
// {access_token, app_id, app_secret}; the app id is not secret and is also copied to the meta column, read from there.
// The System User token and the app secret are one secret: they must never be paired with another app.
const secretSchema = z.object({ access_token: z.string().min(1), app_secret: z.string().min(1) });
const metaSchema = z.object({ app_id: z.string().min(1) });

// Whatever is wrong with the stored value, the error says only that it cannot be read: neither the decrypted text nor
// the zod issue (which may echo a value) is allowed into a message.
export function openMetaSecret(
  decrypt: (stored: string) => string,
  secretEnc: string,
  meta: Record<string, unknown>,
): { token: string; appId: string; appSecret: string } {
  let plain: string;
  try {
    plain = decrypt(secretEnc);
  } catch {
    throw new CredentialUnreadableError("the stored secret cannot be decrypted");
  }
  let secret: z.output<typeof secretSchema>;
  try {
    secret = secretSchema.parse(JSON.parse(plain));
  } catch {
    throw new CredentialUnreadableError("the stored secret does not hold a token and an app secret");
  }
  const appId = metaSchema.safeParse(meta);
  if (!appId.success) {
    throw new CredentialUnreadableError("the credential has no Meta app id");
  }
  return { token: secret.access_token, appId: appId.data.app_id, appSecret: secret.app_secret };
}

export class SqlCredentialSource implements MetaCredentialSource {
  constructor(
    private readonly executor: SqlExecutor,
    private readonly decrypt: (stored: string) => string,
  ) {}

  async load(credentialId: string): Promise<MetaCredentialLookup> {
    const result = await this.executor.query(CREDENTIAL_SQL, [credentialId]);
    const row = result.rows[0];
    if (row === undefined) {
      return { status: "unusable", reason: "missing" };
    }
    const parsed = credentialRowSchema.parse(row);
    if (parsed.status !== "active") {
      return { status: "unusable", reason: parsed.status };
    }
    return {
      status: "active",
      credential: openMetaSecret(this.decrypt, parsed.secret_enc, parsed.meta),
      secretEnc: parsed.secret_enc,
    };
  }

  async markFailed(credentialId: string, failure: CredentialFailure): Promise<void> {
    const lastError = {
      at: failure.at.toISOString(),
      message: failure.message,
      code: failure.ref.code,
      subcode: failure.ref.subcode,
      fbtrace_id: failure.ref.fbtraceId,
      http_status: failure.ref.httpStatus,
      kind: failure.ref.kind,
    };
    // An error without a Meta code (one the client built itself) is named by its kind.
    const errorCode = `META_${String(failure.ref.code ?? failure.ref.kind)}`;
    await this.executor.query(CREDENTIAL_FAILED_SQL, [
      credentialId,
      JSON.stringify(lastError),
      errorCode,
      failure.secretEnc,
    ]);
  }

  async markUnreadable(credentialId: string, at: Date, message: string): Promise<void> {
    const lastError = JSON.stringify({ at: at.toISOString(), message });
    await this.executor.query(CREDENTIAL_FAILED_SQL, [credentialId, lastError, SECRET_UNREADABLE, null]);
  }
}

// The Watermark is the idempotency key of the ingestion (spec 17). This only opens a row that does not exist yet:
// a row that is already ok, retrying or held is not pulled back to pending, so a re-pull of the current day never makes
// Coverage flap. data-core moves it to ok when the payload is written.
export const WATERMARK_PENDING_SQL = `
INSERT INTO ingestion_watermarks
  (source, ad_account_id, reporting_date, reporting_hour, kind, status, hourly_unavailable)
SELECT 'meta', $1::uuid, $2::date, hour, $4, 'pending', $5::boolean
FROM unnest($3::smallint[]) AS hour
ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind)
DO NOTHING`;

export class SqlWatermarkStore implements WatermarkStore {
  constructor(private readonly executor: SqlExecutor) {}

  async markPending(input: PendingWatermark): Promise<void> {
    await this.executor.query(WATERMARK_PENDING_SQL, [
      input.adAccountId,
      input.reportingDate,
      input.hours,
      input.kind,
      input.hourlyUnavailable,
    ]);
  }
}

// An FX Rate for the Reporting Date itself is official; anything else is Provisional FX. The migration keeps USD as the
// source currency and the Original Currency as target, data-core reads both directions, so this does too.
const FX_SQL = `
SELECT 1 AS one
FROM fx_daily_rates
WHERE rate_date = $2::date
  AND ((source_currency = 'USD' AND target_currency = $1) OR (source_currency = $1 AND target_currency = 'USD'))
LIMIT 1`;

export class SqlFxLookup implements FxRateLookup {
  constructor(private readonly executor: SqlExecutor) {}

  async hasOfficialRate(currency: string, date: string): Promise<boolean> {
    const result = await this.executor.query(FX_SQL, [currency, date]);
    return result.rows.length > 0;
  }
}
