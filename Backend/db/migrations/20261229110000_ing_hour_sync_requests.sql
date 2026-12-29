-- migrate:up
-- Hours picked on the Data Health heatmap to be pulled again now, one row per Ad Account and Reporting Date. It is not
-- a reconcile_requests row: that table holds one open request in total, so a waiting pass would refuse the picked hours.
-- handled_at is set once the pulls are on their queue; a row without it is read again by the next every-minute tick.
CREATE TABLE hour_sync_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users (id),
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id),
  reporting_date date NOT NULL,
  hours smallint[] NOT NULL CHECK (cardinality(hours) > 0 AND 0 <= ALL (hours) AND 23 >= ALL (hours)),
  requested_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);

CREATE INDEX hour_sync_requests_open_idx ON hour_sync_requests (requested_at) WHERE handled_at IS NULL;

-- Tells the scheduler at once, so the pull does not wait for the tick. One notification per statement, however many
-- rows it adds; it carries no payload because the scheduler reads every open row.
CREATE FUNCTION notify_hour_sync_requested() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('hour_sync_requested', '');
  RETURN NULL;
END;
$$;

CREATE TRIGGER hour_sync_requests_notify
  AFTER INSERT ON hour_sync_requests
  FOR EACH STATEMENT EXECUTE FUNCTION notify_hour_sync_requested();

-- migrate:down
DROP TABLE IF EXISTS hour_sync_requests;
DROP FUNCTION IF EXISTS notify_hour_sync_requested();
