-- migrate:up
-- An Ad Account that starts being tracked announces itself on the ad_account_tracked channel, so the workers can pull
-- its structure at once instead of waiting for the hourly structure-sync tick. Until that pull lands, the delivery
-- pulls create its Campaigns without an App. The trigger sits on the table, so tracking through the api, a script or
-- plain SQL all notify; the payload is the ad_accounts id. pg_notify is delivered on commit and dropped on rollback.
CREATE FUNCTION notify_ad_account_tracked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_tracked AND (TG_OP = 'INSERT' OR NOT OLD.is_tracked) THEN
    PERFORM pg_notify('ad_account_tracked', NEW.id::text);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER ad_accounts_notify_tracked
  AFTER INSERT OR UPDATE OF is_tracked ON ad_accounts
  FOR EACH ROW EXECUTE FUNCTION notify_ad_account_tracked();

-- migrate:down
DROP TRIGGER ad_accounts_notify_tracked ON ad_accounts;
DROP FUNCTION notify_ad_account_tracked();
