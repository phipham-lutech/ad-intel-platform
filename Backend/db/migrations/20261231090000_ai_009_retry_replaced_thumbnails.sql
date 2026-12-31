-- migrate:up
-- Meta signs its CDN image URLs and names the moment they stop working in the query as `oe`, Unix seconds in hex. NULL
-- means the URL names no such moment, so a reader has to treat it as live.
CREATE FUNCTION media_url_expires_at(url text) RETURNS timestamptz LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT to_timestamp(('x' || lpad(substring(url FROM '[?&]oe=([0-9A-Fa-f]{8})(?:&|$)'), 16, '0'))::bit(64)::bigint)
$$;

-- The thumbnail the last THUMBNAIL_UNAVAILABLE failure was about: once the Creative has another one, the failure says
-- nothing about it, so the Creative is tried again even with its attempts used up.
ALTER TABLE creative_ai_analyses ADD COLUMN failed_thumbnail_url text;

-- migrate:down
ALTER TABLE creative_ai_analyses DROP COLUMN failed_thumbnail_url;
DROP FUNCTION media_url_expires_at(text);
