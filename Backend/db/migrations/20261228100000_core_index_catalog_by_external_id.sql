-- migrate:up
-- Adjust names a Campaign, an ad or a video by its Ad Platform id alone. The unique keys of these tables start with
-- another column, so such a lookup read a whole index: once per payload, and in the Data Health sweep once per open
-- Orphan alert, which kept one core busy for minutes.
CREATE INDEX campaigns_external_id_idx ON campaigns (external_id);
CREATE INDEX ads_external_id_idx ON ads (external_id);
CREATE INDEX platform_media_external_ref_idx ON platform_media (external_ref);

-- migrate:down
DROP INDEX platform_media_external_ref_idx;
DROP INDEX ads_external_id_idx;
DROP INDEX campaigns_external_id_idx;
