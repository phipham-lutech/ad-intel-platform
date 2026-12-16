-- migrate:up
ALTER TABLE ads ADD COLUMN preview_url text CHECK (preview_url <> '');
COMMENT ON COLUMN ads.preview_url IS
  'Page on the Ad Platform that previews the Ad (Meta preview_shareable_link). A link to open, not a media file.';

-- migrate:down
ALTER TABLE ads DROP COLUMN preview_url;
