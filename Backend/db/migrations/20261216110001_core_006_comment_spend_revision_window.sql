-- migrate:up
COMMENT ON TABLE spend_revisions IS
  'Append-only log of Spend changes inside the Spend revision window (spec 9.3, 30 days by default). Source of '
  'Revision Stability and of Cost Export cache invalidation.';

-- migrate:down
COMMENT ON TABLE spend_revisions IS
  'Append-only log of Spend changes inside the 7 day window. Source of Revision Stability and of Cost Export cache '
  'invalidation.';
