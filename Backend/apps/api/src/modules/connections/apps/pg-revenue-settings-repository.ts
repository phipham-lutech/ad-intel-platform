import type {
  PriceBasis,
  RevenueSettingsRecord,
  RevenueSettingsRepository,
  RevenueStream,
} from "./revenue-settings.repository";
import type { Pool } from "pg";

interface SettingsRow {
  app_exists: boolean;
  price_basis: PriceBasis | null;
  tax_rate: string | null;
  refund_rate: string | null;
  iap_verified: boolean | null;
}

interface FeeRow {
  stream: RevenueStream;
  effective_from: string;
  rate: string;
}

// Rates come back through trim_scale, so 0.1500 reads as "0.15" and the API returns what was sent.
export class PgRevenueSettingsRepository implements RevenueSettingsRepository {
  constructor(private readonly pool: Pool) {}

  async find(appId: string): Promise<RevenueSettingsRecord | null | undefined> {
    const settings = await this.pool.query<SettingsRow>(
      `SELECT true AS app_exists, s.price_basis, trim_scale(s.tax_rate)::text AS tax_rate,
              trim_scale(s.refund_rate)::text AS refund_rate, s.iap_verified
       FROM apps a LEFT JOIN app_revenue_settings s ON s.app_id = a.id
       WHERE a.id = $1`,
      [appId],
    );
    const row = settings.rows[0];
    if (row === undefined) return undefined;
    const fees = await this.pool.query<FeeRow>(
      `SELECT stream, to_char(effective_from, 'YYYY-MM-DD') AS effective_from, trim_scale(rate)::text AS rate
       FROM app_store_fees WHERE app_id = $1 ORDER BY stream, effective_from`,
      [appId],
    );
    if (row.price_basis === null && fees.rows.length === 0) return null;
    return {
      priceBasis: row.price_basis ?? "gross_incl_tax",
      taxRate: row.tax_rate ?? "0",
      refundRate: row.refund_rate ?? "0",
      iapVerified: row.iap_verified ?? false,
      fees: fees.rows.map((fee) => ({ stream: fee.stream, effectiveFrom: fee.effective_from, rate: fee.rate })),
    };
  }

  async save(appId: string, settings: RevenueSettingsRecord): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const app = await client.query("SELECT 1 FROM apps WHERE id = $1 FOR UPDATE", [appId]);
      if (app.rowCount === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(
        `INSERT INTO app_revenue_settings (app_id, price_basis, tax_rate, refund_rate, iap_verified)
         VALUES ($1, $2, $3::numeric, $4::numeric, $5)
         ON CONFLICT (app_id) DO UPDATE SET
           price_basis = EXCLUDED.price_basis, tax_rate = EXCLUDED.tax_rate, refund_rate = EXCLUDED.refund_rate,
           iap_verified = EXCLUDED.iap_verified, updated_at = now()`,
        [appId, settings.priceBasis, settings.taxRate, settings.refundRate, settings.iapVerified],
      );
      await client.query("DELETE FROM app_store_fees WHERE app_id = $1", [appId]);
      await client.query(
        `INSERT INTO app_store_fees (app_id, stream, effective_from, rate)
         SELECT $1, t.stream, t.effective_from, t.rate
         FROM unnest($2::text[], $3::date[], $4::numeric[]) AS t (stream, effective_from, rate)`,
        [
          appId,
          settings.fees.map((fee) => fee.stream),
          settings.fees.map((fee) => fee.effectiveFrom),
          settings.fees.map((fee) => fee.rate),
        ],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
