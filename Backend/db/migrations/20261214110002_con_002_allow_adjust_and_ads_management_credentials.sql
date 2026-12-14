-- migrate:up
ALTER TABLE credentials DROP CONSTRAINT credentials_platform_code_fkey;

CREATE FUNCTION credentials_check_platform_code() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.platform_code IN ('adjust', 'ads_management')
     OR EXISTS (SELECT 1 FROM ad_platforms WHERE code = NEW.platform_code) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'credentials.platform_code % is not an Ad Platform, adjust or ads_management', NEW.platform_code
    USING ERRCODE = '23503';
END;
$$;

CREATE TRIGGER credentials_platform_code_check
  BEFORE INSERT OR UPDATE OF platform_code ON credentials
  FOR EACH ROW EXECUTE FUNCTION credentials_check_platform_code();

COMMENT ON TRIGGER credentials_platform_code_check ON credentials IS
  'Replaces the foreign key to ad_platforms: Adjust and Ads Management hold credentials but are not Ad Platforms.';

-- migrate:down
DROP TRIGGER credentials_platform_code_check ON credentials;
DROP FUNCTION credentials_check_platform_code();
DELETE FROM credentials WHERE platform_code IN ('adjust', 'ads_management');
ALTER TABLE credentials
  ADD CONSTRAINT credentials_platform_code_fkey FOREIGN KEY (platform_code) REFERENCES ad_platforms (code);
