-- migrate:up
-- A request from Data Health to run the reconciliation now. The API only writes a row, in the same request that the
-- audit log records; the worker picks it up on its next tick, runs it once and marks it done. A request that is still
-- open is never queued twice, so repeated clicks run one pass.
CREATE TABLE reconcile_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users (id),
  ad_account_id uuid REFERENCES ad_accounts (id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  error text
);

CREATE UNIQUE INDEX reconcile_requests_one_open_idx ON reconcile_requests ((true)) WHERE status IN ('queued', 'running');

-- migrate:down
DROP TABLE IF EXISTS reconcile_requests;
