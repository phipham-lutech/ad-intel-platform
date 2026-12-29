import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import sharp from "sharp";

import { runCreativeIdentity } from "./creative-identity-job";
import { linkByPHash } from "./link-by-phash";
import { PgCreativeIdentityStore } from "./pg-identity-store";
import { ThumbnailFetchError } from "./thumbnail-fetcher";

import type { ThumbnailFetcher } from "./thumbnail-fetcher";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgCreativeIdentityStore integration tests are skipped");

const BASE = "f0f0f0f0f0f0f0f0";
const ONE_BIT = "f0f0f0f0f0f0f0f1";
const SIZE = 256;

async function picture(seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(SIZE * SIZE * 3);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const offset = (y * SIZE + x) * 3;
      const blob = Math.hypot(x - (60 + seed * 37), y - (90 + seed * 23)) < 50 + seed * 4 ? 120 : 0;
      raw[offset] = (x * (1 + seed) + blob) % 256;
      raw[offset + 1] = (y * 2 + seed * 40 + blob) % 256;
      raw[offset + 2] = ((x + y) / 2 + seed * 90) % 256;
    }
  }
  return sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .png()
    .toBuffer();
}

suite("PgCreativeIdentityStore against Postgres", () => {
  let pool: Pool;
  let store: PgCreativeIdentityStore;
  let accountId: string;
  const tag = randomUUID().slice(0, 8);

  async function addMedia(
    ref: string,
    thumbnailUrl: string | null = null,
    phash: string | null = null,
  ): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, phash)
       VALUES ('meta', $1, $2, 'image', $3, $4) RETURNING id`,
      [accountId, `${tag}-${ref}`, thumbnailUrl, phash],
    );
    const row = result.rows[0];
    if (!row) throw new Error("no media row");
    return row.id;
  }

  async function creativeOf(mediaId: string): Promise<string | null> {
    const result = await pool.query<{ creative_id: string | null }>(
      "SELECT creative_id FROM platform_media WHERE id = $1",
      [mediaId],
    );
    return result.rows[0]?.creative_id ?? null;
  }

  async function linksOf(mediaId: string): Promise<{ source: string; confidence: string; creative_id: string }[]> {
    const result = await pool.query<{ source: string; confidence: string; creative_id: string }>(
      "SELECT source, confidence::text, creative_id FROM creative_links WHERE platform_media_id = $1",
      [mediaId],
    );
    return result.rows;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    store = new PgCreativeIdentityStore(pool);
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'CRE-001 test account', 'USD', 'UTC') RETURNING id`,
      [`cre001-${tag}`],
    );
    accountId = account.rows[0]?.id ?? "";
  });

  afterAll(async () => {
    await pool.query(
      `DELETE FROM creatives WHERE id IN (
         SELECT creative_id FROM platform_media WHERE ad_account_id = $1 AND creative_id IS NOT NULL)`,
      [accountId],
    );
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.end();
  });

  it("lists only media with a thumbnail and no pHash, in id order after the cursor", async () => {
    const pending = await addMedia("pending", "https://cdn.example.com/p.png");
    await addMedia("no-thumb");
    await addMedia("hashed", "https://cdn.example.com/h.png", "0000000000000000");
    const all = await store.listPending(null, 1000, new Date());
    const mine = all.filter((row) => row.id === pending);
    expect(mine).toEqual([{ id: pending, thumbnailUrl: "https://cdn.example.com/p.png", attempts: 0 }]);
    expect(await store.listPending(pending, 1000, new Date())).not.toContainEqual(
      expect.objectContaining({ id: pending }),
    );
  });

  it("names a new Creative after the oldest named Ad that shows the media", async () => {
    const media = await addMedia("named");
    const bare = await addMedia("bare");
    const campaign = await pool.query<{ id: string }>(
      `INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status)
       VALUES ('meta', $1, $2, 'Campaign', 'ACTIVE') RETURNING id`,
      [accountId, `${tag}-campaign`],
    );
    const campaignId = campaign.rows[0]?.id ?? "";
    for (const [externalId, name] of [
      ["120000000000000010", "Hook B (2)"],
      ["120000000000000002", "Hook A"],
      ["120000000000000001", "120000000000000001"],
    ]) {
      await pool.query(
        `INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status) VALUES ($1, $2, $3, $4, 'ACTIVE')`,
        [campaignId, externalId, name, media],
      );
    }
    try {
      await linkByPHash(store, media, "1234123412341234", 0);
      await linkByPHash(store, bare, "4321432143214321", 0);
      const names = await pool.query<{ id: string; display_name: string }>(
        `SELECT pm.id, c.display_name FROM platform_media pm
           JOIN creatives c ON c.id = pm.creative_id WHERE pm.id = ANY($1)`,
        [[media, bare]],
      );
      const byMedia = new Map(names.rows.map((row) => [row.id, row.display_name]));
      expect(byMedia.get(media)).toBe("Hook A");
      expect(byMedia.get(bare)).toBe(`${tag}-bare`);
    } finally {
      await pool.query("DELETE FROM ads WHERE campaign_id = $1", [campaignId]);
      await pool.query("DELETE FROM campaigns WHERE id = $1", [campaignId]);
    }
  });

  it("links a second compression to the first one's Creative and records source and confidence", async () => {
    const first = await addMedia("first");
    const second = await addMedia("second");
    const farAway = await addMedia("far");
    expect((await linkByPHash(store, first, BASE, 6)).status).toBe("created");
    expect((await linkByPHash(store, second, ONE_BIT, 6)).status).toBe("linked");
    expect((await linkByPHash(store, farAway, "0f0f0f0f0f0f0f0f", 6)).status).toBe("created");

    expect(await creativeOf(second)).toBe(await creativeOf(first));
    expect(await creativeOf(farAway)).not.toBe(await creativeOf(first));
    expect(await linksOf(second)).toEqual([
      { source: "phash", confidence: "0.984", creative_id: await creativeOf(first) },
    ]);
    const stored = await pool.query<{ phash: string }>("SELECT phash FROM platform_media WHERE id = $1", [second]);
    expect(stored.rows[0]?.phash).toBe(ONE_BIT);
  });

  it("joins the same hash before a near one, and the oldest media of several with that hash", async () => {
    const near = await addMedia("near");
    await linkByPHash(store, near, "3c3c3c3c3c3c3c3d", 0);
    const oldest = await addMedia("same-oldest");
    await linkByPHash(store, oldest, "3c3c3c3c3c3c3c3c", 0);
    const younger = await addMedia("same-younger", null, "3c3c3c3c3c3c3c3c");
    const other = await pool.query<{ id: string }>(
      "INSERT INTO creatives (display_name) VALUES ('other') RETURNING id",
    );
    await pool.query("UPDATE platform_media SET creative_id = $1 WHERE id = $2", [other.rows[0]?.id, younger]);
    const unlinked = await addMedia("same-unlinked", null, "3c3c3c3c3c3c3c3c");
    await pool.query("UPDATE platform_media SET created_at = '2020-01-01' WHERE id = $1", [unlinked]);

    const added = await addMedia("same-added");
    expect(await linkByPHash(store, added, "3c3c3c3c3c3c3c3c", 6)).toEqual({
      status: "linked",
      creativeId: await creativeOf(oldest),
      distance: 0,
    });
  });

  it("does not overwrite a manual link", async () => {
    const anchor = await addMedia("manual-anchor");
    await linkByPHash(store, anchor, "aaaaaaaaaaaaaaaa", 6);
    const manual = await addMedia("manual-target");
    const creative = await pool.query<{ id: string }>(
      "INSERT INTO creatives (display_name) VALUES ('by hand') RETURNING id",
    );
    const chosen = creative.rows[0]?.id ?? "";
    await pool.query(
      "INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'manual', 1)",
      [chosen, manual],
    );
    await pool.query("UPDATE platform_media SET creative_id = $1 WHERE id = $2", [chosen, manual]);

    const outcome = await linkByPHash(store, manual, "aaaaaaaaaaaaaaab", 6);
    expect(outcome).toEqual({ status: "kept", reason: "manual" });
    expect(await creativeOf(manual)).toBe(chosen);
    expect((await linksOf(manual)).map((link) => link.source)).toEqual(["manual"]);
  });

  it("never lets two concurrent workers create two Creatives for one picture", async () => {
    const left = await addMedia("race-left");
    const right = await addMedia("race-right");
    await Promise.all([
      linkByPHash(store, left, "1234567812345678", 6),
      linkByPHash(store, right, "1234567812345679", 6),
    ]);
    expect(await creativeOf(left)).toBe(await creativeOf(right));
  });

  it("groups real thumbnails that differ only in compression and records a failed download", async () => {
    const original = await picture(2);
    const files = new Map<string, Buffer>([
      [`https://cdn.example.com/${tag}/meta.png`, original],
      [`https://cdn.example.com/${tag}/tiktok.jpg`, await sharp(original).jpeg({ quality: 35 }).toBuffer()],
      [`https://cdn.example.com/${tag}/other.png`, await picture(4)],
    ]);
    const fetchThumbnail: ThumbnailFetcher = (thumbnailUrl) => {
      const file = files.get(thumbnailUrl);
      return file ? Promise.resolve(file) : Promise.reject(new ThumbnailFetchError("http_status", "404", false));
    };
    const meta = await addMedia("real-meta", `https://cdn.example.com/${tag}/meta.png`);
    const tiktok = await addMedia("real-tiktok", `https://cdn.example.com/${tag}/tiktok.jpg`);
    const other = await addMedia("real-other", `https://cdn.example.com/${tag}/other.png`);
    const dead = await addMedia("real-dead", `https://cdn.example.com/${tag}/dead.png`);

    const result = await runCreativeIdentity({
      store,
      fetchThumbnail,
      maxDistance: 6,
      batchSize: 50,
      maxPerRun: 100_000,
      logger: { warn: () => undefined },
    });

    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(await creativeOf(tiktok)).toBe(await creativeOf(meta));
    expect(await creativeOf(meta)).not.toBeNull();
    expect(await creativeOf(other)).not.toBe(await creativeOf(meta));
    expect(await creativeOf(dead)).toBeNull();
    const again = await store.listPending(null, 100_000, new Date());
    expect(again.map((row) => row.id)).not.toContain(dead);
    expect(again.map((row) => row.id)).not.toContain(meta);
    const failure = await pool.query<{ phash_failed_url: string; phash_attempts: number; phash_retry_at: Date | null }>(
      "SELECT phash_failed_url, phash_attempts, phash_retry_at FROM platform_media WHERE id = $1",
      [dead],
    );
    expect(failure.rows[0]).toEqual({
      phash_failed_url: `https://cdn.example.com/${tag}/dead.png`,
      phash_attempts: 1,
      phash_retry_at: null,
    });

    await pool.query("UPDATE platform_media SET thumbnail_url = $2 WHERE id = $1", [
      dead,
      `https://cdn.example.com/${tag}/fresh.png`,
    ]);
    const refreshed = await store.listPending(null, 100_000, new Date());
    expect(refreshed).toContainEqual({
      id: dead,
      thumbnailUrl: `https://cdn.example.com/${tag}/fresh.png`,
      attempts: 0,
    });
  });

  it("lists a retryable failure again only once its retry is due", async () => {
    const flaky = await addMedia("flaky", `https://cdn.example.com/${tag}/flaky.png`);
    const due = new Date("2026-12-14T00:15:00Z");
    await store.recordFailure({
      mediaId: flaky,
      thumbnailUrl: `https://cdn.example.com/${tag}/flaky.png`,
      attempts: 2,
      retryAt: due,
      error: "thumbnail host answered 503",
    });
    const before = await store.listPending(null, 100_000, new Date("2026-12-14T00:14:59Z"));
    expect(before.map((row) => row.id)).not.toContain(flaky);
    const after = await store.listPending(null, 100_000, due);
    expect(after).toContainEqual({ id: flaky, thumbnailUrl: `https://cdn.example.com/${tag}/flaky.png`, attempts: 2 });

    await linkByPHash(store, flaky, "abcdefabcdefabcd", 6);
    const cleared = await pool.query<{ phash_failed_url: string | null; phash_attempts: number }>(
      "SELECT phash_failed_url, phash_attempts FROM platform_media WHERE id = $1",
      [flaky],
    );
    expect(cleared.rows[0]).toEqual({ phash_failed_url: null, phash_attempts: 0 });
  });
});
