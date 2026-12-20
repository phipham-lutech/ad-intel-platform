-- migrate:up
-- Every call to the Cost Export is recorded, including refused ones. consumer_id is NULL when the key matched no
-- Cost Consumer. Keys and signatures are never stored here.
CREATE TABLE export_call_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  called_at timestamptz NOT NULL DEFAULT now(),
  consumer_id uuid REFERENCES cost_consumers (id),
  client_ip inet,
  store_id text,
  platform_filter text[],
  from_date date,
  to_date date,
  status_code smallint NOT NULL CHECK (status_code BETWEEN 100 AND 599),
  error_code text,
  duration_ms integer NOT NULL CHECK (duration_ms >= 0)
);

CREATE INDEX export_call_log_consumer_called_idx ON export_call_log (consumer_id, called_at DESC);
CREATE INDEX export_call_log_called_idx ON export_call_log (called_at);

COMMENT ON TABLE export_call_log IS
  'Call history of GET /api/export/cost. Kept 13 months (retention job not yet written).';

-- migrate:down
DROP TABLE IF EXISTS export_call_log;
