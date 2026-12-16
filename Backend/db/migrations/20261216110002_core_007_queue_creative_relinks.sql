-- migrate:up
-- agg_creative_daily is built from fact_delivery_hourly through ads.platform_media_id and platform_media.creative_id.
-- Moving either link changes which Creative a day of Spend belongs to without touching a fact row, so the incremental
-- rollup (which follows fact_delivery_hourly.observed_at) would never see it. These triggers queue the change; the
-- rollup recomputes the affected Creatives on the Reporting Dates of the facts and then deletes the queue rows.
CREATE TABLE rollup_creative_relinks (
  id bigserial PRIMARY KEY,
  -- The Creative whose aggregate rows may now be wrong: the one a link left and the one it joined.
  creative_id uuid NOT NULL,
  -- What to read the Reporting Dates from: every Ad of a Platform Media, or one Ad.
  platform_media_id uuid,
  ad_id uuid,
  queued_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rollup_creative_relinks_one_target CHECK (num_nonnulls(platform_media_id, ad_id) = 1)
);

COMMENT ON TABLE rollup_creative_relinks IS
  'Queue of Creative links that moved after their facts were rolled up (platform_media.creative_id and '
  'ads.platform_media_id). No foreign keys: a deleted Creative still has to be recomputed. Drained by the rollup.';

CREATE FUNCTION rollup_queue_media_relink() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rollup_creative_relinks (creative_id, platform_media_id)
  SELECT creative_id, NEW.id FROM (VALUES (OLD.creative_id), (NEW.creative_id)) AS v (creative_id)
  WHERE creative_id IS NOT NULL;
  RETURN NULL;
END;
$$;

CREATE TRIGGER platform_media_queue_relink
  AFTER UPDATE OF creative_id ON platform_media
  FOR EACH ROW
  WHEN (OLD.creative_id IS DISTINCT FROM NEW.creative_id)
  EXECUTE FUNCTION rollup_queue_media_relink();

CREATE FUNCTION rollup_queue_ad_relink() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rollup_creative_relinks (creative_id, ad_id)
  SELECT DISTINCT m.creative_id, NEW.id FROM platform_media m
  WHERE m.id IN (OLD.platform_media_id, NEW.platform_media_id) AND m.creative_id IS NOT NULL;
  RETURN NULL;
END;
$$;

CREATE TRIGGER ads_queue_relink
  AFTER UPDATE OF platform_media_id ON ads
  FOR EACH ROW
  WHEN (OLD.platform_media_id IS DISTINCT FROM NEW.platform_media_id)
  EXECUTE FUNCTION rollup_queue_ad_relink();

-- A merge or an enrichment release deletes the emptied Creative in the transaction that moved its media, before the
-- rollup has taken its days away; its rollup rows only describe a Creative that no longer exists, so they go with it.
ALTER TABLE agg_creative_daily DROP CONSTRAINT agg_creative_daily_creative_id_fkey;
ALTER TABLE agg_creative_daily ADD CONSTRAINT agg_creative_daily_creative_id_fkey
  FOREIGN KEY (creative_id) REFERENCES creatives (id) ON DELETE CASCADE;

-- migrate:down
ALTER TABLE agg_creative_daily DROP CONSTRAINT agg_creative_daily_creative_id_fkey;
ALTER TABLE agg_creative_daily ADD CONSTRAINT agg_creative_daily_creative_id_fkey
  FOREIGN KEY (creative_id) REFERENCES creatives (id);
DROP TRIGGER ads_queue_relink ON ads;
DROP FUNCTION rollup_queue_ad_relink();
DROP TRIGGER platform_media_queue_relink ON platform_media;
DROP FUNCTION rollup_queue_media_relink();
DROP TABLE rollup_creative_relinks;
