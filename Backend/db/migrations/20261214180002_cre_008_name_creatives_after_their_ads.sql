-- migrate:up
-- Creative Identity used to name a new Creative after the platform's media id. A Creative still named after one of
-- its Platform Media takes the name of the oldest Ad that shows that media and has a name of its own, the rule new
-- Creatives follow. A name an operator or enrichment gave is never one of the media ids, so it is left alone.
UPDATE creatives c
   SET display_name = named.name
  FROM (
    SELECT DISTINCT ON (owner.id) owner.id AS creative_id, a.name
      FROM creatives owner
      JOIN platform_media pm ON pm.creative_id = owner.id AND pm.external_ref = owner.display_name
      JOIN ads a ON a.platform_media_id = pm.id AND a.name <> '' AND a.name <> a.external_id
     ORDER BY owner.id, length(a.external_id), a.external_id
  ) named
 WHERE c.id = named.creative_id;

-- migrate:down
-- Data only: the media id each renamed Creative had is not kept, so there is nothing to restore.
SELECT 1;
