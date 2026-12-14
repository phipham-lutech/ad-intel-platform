-- migrate:up
CREATE TABLE rollup_watermarks (
  name text PRIMARY KEY CHECK (name <> ''),
  observed_through timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE rollup_watermarks IS
  'Progress of the incremental rollup (spec 9.1): the newest fact_delivery_hourly.observed_at that a rollup pass has '
  'taken into agg_app_hourly_spend, agg_campaign_daily and agg_creative_daily. One row per source table; the pass '
  'reads back a little before this instant because a writer transaction stamps observed_at when it starts, not when it '
  'commits.';
COMMENT ON COLUMN rollup_watermarks.name IS 'Source table of the rollup, for example fact_delivery_hourly.';

-- migrate:down
DROP TABLE rollup_watermarks;
