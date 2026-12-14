-- migrate:up
CREATE UNLOGGED TABLE stg_fact_delivery_hourly (
  batch_id uuid NOT NULL,
  reporting_date date NOT NULL,
  reporting_hour smallint NOT NULL,
  ad_id uuid NOT NULL,
  campaign_id uuid NOT NULL,
  app_id uuid,
  os text,
  platform_code text NOT NULL,
  spend_original numeric(24, 6) NOT NULL,
  original_currency text NOT NULL,
  fx_rate_applied numeric(20, 8) NOT NULL,
  fx_provisional boolean NOT NULL,
  spend_usd numeric(24, 6) NOT NULL,
  hourly_unavailable boolean NOT NULL,
  impressions bigint NOT NULL,
  link_clicks bigint NOT NULL,
  all_clicks bigint NOT NULL,
  click_through_installs bigint,
  view_through_installs bigint,
  hook_views bigint,
  video_plays bigint
);

COMMENT ON TABLE stg_fact_delivery_hourly IS
  'COPY target of the data-core writer (spec 9.3). One transaction loads its rows under a fresh batch_id, upserts them '
  'into fact_delivery_hourly and deletes them again, so a committed row never stays here and a crash loses nothing '
  '(UNLOGGED is safe because the table is empty outside a transaction). No constraints: the fact table checks them.';

CREATE INDEX stg_fact_delivery_hourly_batch_id_idx ON stg_fact_delivery_hourly (batch_id);

CREATE TABLE event_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  event_type text NOT NULL CHECK (event_type <> ''),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

COMMENT ON TABLE event_outbox IS
  'Events for the Redis Stream events, written in the same transaction as the change that caused them and published '
  'after commit, so a Redis outage delays an event but never loses it. payload is the events.v1 JSON. Delivery is at '
  'least once; consumers must treat a repeated event_id as a no-op.';

CREATE INDEX event_outbox_pending_idx ON event_outbox (id) WHERE published_at IS NULL;

-- migrate:down
DROP TABLE event_outbox;
DROP TABLE stg_fact_delivery_hourly;
