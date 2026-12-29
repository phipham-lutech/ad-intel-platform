import type {
  CreativeIdentityStore,
  HashFailure,
  IdentityTransaction,
  LinkSource,
  NearestMedia,
  PendingMedia,
} from "./types";
import type { Pool, PoolClient } from "pg";

// Held for the length of every link decision so concurrent workers see each other's new Creatives.
export const IDENTITY_LOCK_KEY = 7_210_001;

// The condition of platform_media_linked_phash_idx, word for word: only then does Postgres use that index.
const LINKED_HASH_SQL = "creative_id IS NOT NULL AND phash ~ '^[0-9a-f]{16}$'";

// The oldest Ad that shows the media and has a name of its own (data-core stores the Ad id as the name of an unnamed
// Ad); Ad ids are numeric, so the shorter id is the older one. The media id is the name when no Ad has one.
const MEDIA_DISPLAY_NAME_SQL = `COALESCE(
  (SELECT a.name FROM ads a
    WHERE a.platform_media_id = pm.id AND a.name <> '' AND a.name <> a.external_id
    ORDER BY length(a.external_id), a.external_id LIMIT 1),
  pm.external_ref)`;

interface MediaRow {
  id: string;
  external_ref: string;
  display_name: string;
  phash: string | null;
  creative_id: string | null;
  link_source: LinkSource | null;
}

interface NearestRow {
  id: string;
  creative_id: string;
  distance: string;
}

class PgIdentityTransaction implements IdentityTransaction {
  constructor(private readonly client: PoolClient) {}

  async getMedia(mediaId: string): ReturnType<IdentityTransaction["getMedia"]> {
    // An operator's decision beats enrichment, which beats pHash, so the strongest link source on the media wins.
    const result = await this.client.query<MediaRow>(
      `SELECT pm.id, pm.external_ref, pm.phash, pm.creative_id, ${MEDIA_DISPLAY_NAME_SQL} AS display_name,
              (SELECT cl.source FROM creative_links cl
                WHERE cl.platform_media_id = pm.id
                ORDER BY CASE cl.source WHEN 'manual' THEN 0 WHEN 'enrichment' THEN 1 ELSE 2 END
                LIMIT 1) AS link_source
         FROM platform_media pm WHERE pm.id = $1`,
      [mediaId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      externalRef: row.external_ref,
      displayName: row.display_name,
      phash: row.phash,
      creativeId: row.creative_id,
      linkSource: row.link_source,
    };
  }

  async setPHash(mediaId: string, phash: string): Promise<void> {
    await this.client.query(
      `UPDATE platform_media
          SET phash = $2, phash_failed_url = NULL, phash_attempts = 0, phash_retry_at = NULL, phash_error = NULL
        WHERE id = $1`,
      [mediaId, phash],
    );
  }

  async findNearest(phash: string, maxDistance: number, excludeMediaId: string): Promise<NearestMedia | null> {
    // More than half of the media share their hash with another one, and the index finds that one at once. Only the
    // others are compared with every hash.
    const same = await this.client.query<NearestRow>(
      `SELECT id, creative_id, 0 AS distance FROM platform_media
        WHERE phash = $1 AND id <> $2 AND ${LINKED_HASH_SQL}
        ORDER BY created_at, id LIMIT 1`,
      [phash, excludeMediaId],
    );
    const row = same.rows[0] ?? (await this.scanNearest(phash, maxDistance, excludeMediaId));
    return row ? { mediaId: row.id, creativeId: row.creative_id, distance: Number(row.distance) } : null;
  }

  private async scanNearest(phash: string, maxDistance: number, excludeMediaId: string) {
    const result = await this.client.query<NearestRow>(
      `SELECT id, creative_id, bit_count(('x' || phash)::bit(64) # ('x' || $1::text)::bit(64)) AS distance
         FROM platform_media
        WHERE ${LINKED_HASH_SQL} AND id <> $3
          AND bit_count(('x' || phash)::bit(64) # ('x' || $1::text)::bit(64)) <= $2
        ORDER BY distance, created_at, id LIMIT 1`,
      [phash, maxDistance, excludeMediaId],
    );
    return result.rows[0];
  }

  async createCreative(displayName: string): Promise<string> {
    const result = await this.client.query<{ id: string }>(
      "INSERT INTO creatives (display_name) VALUES ($1) RETURNING id",
      [displayName],
    );
    const row = result.rows[0];
    if (!row) throw new Error("creative insert returned no row");
    return row.id;
  }

  async linkMedia(link: Parameters<IdentityTransaction["linkMedia"]>[0]): Promise<void> {
    await this.client.query("DELETE FROM creative_links WHERE platform_media_id = $1 AND source = 'phash'", [
      link.mediaId,
    ]);
    await this.client.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (creative_id, platform_media_id)
       DO UPDATE SET source = EXCLUDED.source, confidence = EXCLUDED.confidence`,
      [link.creativeId, link.mediaId, link.source, link.confidence],
    );
    await this.client.query("UPDATE platform_media SET creative_id = $2 WHERE id = $1", [
      link.mediaId,
      link.creativeId,
    ]);
  }
}

export class PgCreativeIdentityStore implements CreativeIdentityStore {
  constructor(private readonly pool: Pool) {}

  async listPending(afterId: string | null, limit: number, now: Date): Promise<PendingMedia[]> {
    const result = await this.pool.query<{ id: string; thumbnail_url: string; attempts: number }>(
      `SELECT id, thumbnail_url,
              CASE WHEN phash_failed_url = thumbnail_url THEN phash_attempts ELSE 0 END AS attempts
         FROM platform_media
        WHERE thumbnail_url IS NOT NULL AND thumbnail_url <> '' AND phash IS NULL
          AND (phash_failed_url IS DISTINCT FROM thumbnail_url OR phash_retry_at <= $3::timestamptz)
          AND ($1::uuid IS NULL OR id > $1::uuid)
        ORDER BY id
        LIMIT $2`,
      [afterId, limit, now],
    );
    return result.rows.map((row) => ({ id: row.id, thumbnailUrl: row.thumbnail_url, attempts: row.attempts }));
  }

  async recordFailure(failure: HashFailure): Promise<void> {
    await this.pool.query(
      `UPDATE platform_media
          SET phash_failed_url = $2, phash_attempts = $3, phash_retry_at = $4, phash_error = left($5, 1000)
        WHERE id = $1 AND phash IS NULL`,
      [failure.mediaId, failure.thumbnailUrl, failure.attempts, failure.retryAt, failure.error],
    );
  }

  async transaction<T>(work: (tx: IdentityTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [IDENTITY_LOCK_KEY]);
      const value = await work(new PgIdentityTransaction(client));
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
