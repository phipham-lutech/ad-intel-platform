-- migrate:up
-- What the platform says about an Ad Account, apart from is_tracked (the admin's choice). It is read when a credential
-- is created or rotated: an account the platform reports disabled, suspended or closed, or one the credential no
-- longer lists, is 'inactive' and gets no scheduled pulls. 'unknown' is an account nobody has checked yet (or whose
-- platform has no status to read) and is pulled as before.
ALTER TABLE ad_accounts
  ADD COLUMN platform_status text NOT NULL DEFAULT 'unknown'
    CHECK (platform_status IN ('active', 'inactive', 'unknown')),
  ADD COLUMN platform_status_reason text,
  ADD COLUMN status_checked_at timestamptz;

COMMENT ON COLUMN ad_accounts.platform_status IS
  'Platform view of the account: active, inactive (disabled, suspended, closed or no longer listed) or unknown. '
  'The scheduler pulls an account only when is_tracked and platform_status <> ''inactive''.';
COMMENT ON COLUMN ad_accounts.platform_status_reason IS
  'Why the account is inactive, as the platform code (META_ACCOUNT_STATUS_2, TIKTOK_STATUS_DISABLE, '
  'GOOGLE_STATUS_SUSPENDED) or NOT_LISTED; null when active or unknown.';

-- migrate:down
ALTER TABLE ad_accounts
  DROP COLUMN status_checked_at,
  DROP COLUMN platform_status_reason,
  DROP COLUMN platform_status;
