import { z } from "zod";

import { loadAdsManagementConfig, loadAdsManagementTuning, type AdsManagementSettings } from "./config";

import type { SqlExecutor, SyncLogger } from "./ports";

// Where the Ads Management connection comes from. Read on every tick, so a credential added, rotated or disabled in
// Settings takes effect without a restart. null means the connection is off.
export interface AdsManagementSettingsSource {
  current(): Promise<AdsManagementSettings | null>;
}

export const ADS_MANAGEMENT_CREDENTIAL_SQL = `
SELECT secret_enc, status
  FROM credentials
 WHERE platform_code = 'ads_management'
 ORDER BY (status = 'active') DESC, COALESCE(rotated_at, created_at) DESC
 LIMIT 1`;

// The secret the api stores for provider ads_management, kind api_key (connections.schemas.ts).
const secretSchema = z.object({ base_url: z.url({ protocol: /^https?$/u }), api_key: z.string().min(1) });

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
// be decrypted or read counts as no credential; neither its text nor a parse issue is logged.
export class PgAdsManagementSettingsSource implements AdsManagementSettingsSource {
  private readonly tuning;
  private readonly fallback;
  private warnedUnreadable = false;

  constructor(
    private readonly sql: SqlExecutor,
    private readonly decrypt: (stored: string) => string,
    source: Source,
    private readonly logger: Pick<SyncLogger, "warn">,
  ) {
    this.tuning = loadAdsManagementTuning(source);
    this.fallback = envAdsManagementSettings(source, logger);
  }

  async current(): Promise<AdsManagementSettings | null> {
    const result = await this.sql.query(ADS_MANAGEMENT_CREDENTIAL_SQL, []);
    const row = result.rows[0];
    if (row !== undefined && row.status !== "active") return null;
    const stored = row?.secret_enc;
    if (typeof stored === "string") {
      const secret = this.open(stored);
      if (secret !== null) {
        this.warnedUnreadable = false;
        return { ...this.tuning, baseUrl: secret.base_url, apiKey: secret.api_key };
      }
      if (!this.warnedUnreadable) {
        this.logger.warn("enrichment-sync: the active ads_management credential cannot be read and is ignored");
        this.warnedUnreadable = true;
      }
    }
    return this.fallback;
  }

  private open(stored: string): z.output<typeof secretSchema> | null {
    try {
      const parsed = secretSchema.safeParse(JSON.parse(this.decrypt(stored)));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}
