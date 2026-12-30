import { z } from "zod";

import { loadAdsManagementConfig, loadAdsManagementTuning, type AdsManagementSettings } from "./config";

import type { SqlExecutor, SyncLogger } from "./ports";

// Where the Ads Management connection comes from. Read on every tick, so a credential added, rotated or disabled in
// Settings takes effect without a restart. null means the connection is off.
export interface AdsManagementSettingsSource {
  current(): Promise<AdsManagementSettings | null>;
  // What Ads Management said about the connection current() gave last.
  rejected(code: string): Promise<void>;
  accepted(): Promise<void>;
}

export const ADS_MANAGEMENT_CREDENTIAL_SQL = `
SELECT id::text AS id, secret_enc, status
  FROM credentials
 WHERE platform_code = 'ads_management'
 ORDER BY (status = 'active') DESC, (status = 'error') DESC, COALESCE(rotated_at, created_at) DESC
 LIMIT 1`;

const REJECTED_SQL = `
UPDATE credentials
   SET status = 'error',
       meta = meta || jsonb_build_object('last_error', $2::jsonb, 'last_error_code', $3::text)
 WHERE id = $1::uuid AND platform_code = 'ads_management' AND status = 'active' AND secret_enc = $4`;

const ACCEPTED_SQL = `
UPDATE credentials
   SET status = 'active', meta = meta - 'last_error' - 'last_error_code'
 WHERE id = $1::uuid AND platform_code = 'ads_management' AND status = 'error' AND secret_enc = $2`;

// The secret the api stores for provider ads_management, kind api_key (connections.schemas.ts).
const secretSchema = z.object({ base_url: z.url({ protocol: /^https?$/u }), api_key: z.string().min(1) });

const credentialRowSchema = z.object({ id: z.string(), secret_enc: z.string(), status: z.string() });

// The connection inside a stored secret, or null when it cannot be read; neither the text nor a parse issue leaves this
// function.
export function openAdsManagementSecret(
  decrypt: (stored: string) => string,
  stored: string,
): z.output<typeof secretSchema> | null {
  try {
    const parsed = secretSchema.safeParse(JSON.parse(decrypt(stored)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface ServedCredential {
  id: string;
  secretEnc: string;
  status: string;
}

type Source = Record<string, string | undefined>;

// The ADS_MANAGEMENT_* env connection, used when Settings holds no credential. An incomplete one is ignored with a
// warning instead of stopping the workers; the error text is not logged since it may echo env values.
export function envAdsManagementSettings(
  source: Source,
  logger: Pick<SyncLogger, "warn">,
): AdsManagementSettings | null {
  try {
    const config = loadAdsManagementConfig(source);
    if (!config.enabled) return null;
    return {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      pageSize: config.pageSize,
      timeoutMs: config.timeoutMs,
      maxPagesPerRun: config.maxPagesPerRun,
    };
  } catch {
    logger.warn("enrichment-sync: ADS_MANAGEMENT_* env is incomplete or invalid and is ignored");
    return null;
  }
}

// The active ads_management credential from the encrypted credentials table, newest first. The env connection is used
// only while Settings holds none: one that is there but turned off means off, not "use the env". A secret that cannot
// be decrypted or read counts as no credential.
// A credential Ads Management refused shows status error but is still tried on every tick: one call each 15 minutes,
// and the first answer turns it active again without an admin.
export class PgAdsManagementSettingsSource implements AdsManagementSettingsSource {
  private readonly tuning;
  private readonly fallback;
  private warnedUnreadable = false;
  private served: ServedCredential | null = null;

  constructor(
    private readonly sql: SqlExecutor,
    private readonly decrypt: (stored: string) => string,
    source: Source,
    private readonly logger: Pick<SyncLogger, "warn">,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.tuning = loadAdsManagementTuning(source);
    this.fallback = envAdsManagementSettings(source, logger);
  }

  async current(): Promise<AdsManagementSettings | null> {
    const result = await this.sql.query(ADS_MANAGEMENT_CREDENTIAL_SQL, []);
    const row = result.rows[0];
    this.served = null;
    if (row?.status === "disabled") return null;
    if (row !== undefined) {
      const { id, secret_enc: stored, status } = credentialRowSchema.parse(row);
      const secret = openAdsManagementSecret(this.decrypt, stored);
      if (secret !== null) {
        this.warnedUnreadable = false;
        this.served = { id, secretEnc: stored, status };
        return { ...this.tuning, baseUrl: secret.base_url, apiKey: secret.api_key };
      }
      if (!this.warnedUnreadable) {
        this.logger.warn("enrichment-sync: the ads_management credential cannot be read and is ignored");
        this.warnedUnreadable = true;
      }
    }
    return this.fallback;
  }

  // The stored credential behind the current connection; null while the connection comes from the env.
  get servedId(): string | null {
    return this.served?.id ?? null;
  }

  async rejected(code: string): Promise<void> {
    if (this.served === null) return;
    const lastError = JSON.stringify({ at: this.now().toISOString(), code });
    await this.sql.query(REJECTED_SQL, [this.served.id, lastError, code, this.served.secretEnc]);
  }

  async accepted(): Promise<void> {
    if (this.served?.status !== "error") return;
    await this.sql.query(ACCEPTED_SQL, [this.served.id, this.served.secretEnc]);
  }
}
