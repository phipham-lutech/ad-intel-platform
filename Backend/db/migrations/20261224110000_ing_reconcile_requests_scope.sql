-- migrate:up
-- What a Data Health request asks for. 'window' pulls today and yesterday first, then T-2..T-7; 'today' pulls today only.
ALTER TABLE reconcile_requests
  ADD COLUMN scope text NOT NULL DEFAULT 'window' CHECK (scope IN ('window', 'today'));

-- migrate:down
ALTER TABLE reconcile_requests DROP COLUMN IF EXISTS scope;
