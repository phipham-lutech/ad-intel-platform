-- migrate:up
-- When the delivery pulls of an Ad Account run again after the platform's rate limit put them off. The wait itself
-- lives in the queue; this copy lets the data health page say why an hour is still missing. The workers only move it
-- forward and never clear it: once the time has passed it means nothing.
ALTER TABLE ad_accounts ADD COLUMN rate_limited_until timestamptz;

COMMENT ON COLUMN ad_accounts.rate_limited_until IS
  'Delivery pulls of today or yesterday wait for the rate limit until this time. Null or in the past: no wait.';

-- migrate:down
ALTER TABLE ad_accounts DROP COLUMN rate_limited_until;
