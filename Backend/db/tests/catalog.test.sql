-- Catalog and identity schema checks. Runs inside one transaction that is rolled back at the end.
-- Every failed check raises an exception, which aborts psql (ON_ERROR_STOP).
BEGIN;

CREATE FUNCTION pg_temp.expect_error(sql text, expected_state text, label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  actual_state text;
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL %: statement succeeded, expected SQLSTATE %', label, expected_state;
EXCEPTION
  WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS actual_state = RETURNED_SQLSTATE;
    IF actual_state <> expected_state THEN
      RAISE EXCEPTION 'FAIL %: got SQLSTATE % (%), expected %', label, actual_state, SQLERRM, expected_state;
    END IF;
END;
$$;

CREATE FUNCTION pg_temp.expect_ok(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
EXCEPTION
  WHEN OTHERS THEN
    RAISE EXCEPTION 'FAIL %: %', label, SQLERRM;
END;
$$;

-- All catalog tables exist
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO missing
  FROM unnest(ARRAY['apps', 'ad_platforms', 'credentials', 'ad_accounts', 'campaigns', 'ad_sets', 'ads',
                    'platform_media', 'creatives', 'creative_links', 'adjust_app_map', 'adjust_campaign_map']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL tables: missing %', missing;
  END IF;
END $$;

-- ad_platforms seed: meta, google, tiktok
DO $$
DECLARE
  codes text;
BEGIN
  SELECT string_agg(code, ',' ORDER BY code) INTO codes FROM ad_platforms;
  IF codes IS DISTINCT FROM 'google,meta,tiktok' THEN
    RAISE EXCEPTION 'FAIL ad_platforms seed: got %', codes;
  END IF;
  IF EXISTS (SELECT 1 FROM ad_platforms WHERE NOT is_active OR display_name = '') THEN
    RAISE EXCEPTION 'FAIL ad_platforms seed: rows must be active with display_name';
  END IF;
END $$;

-- apps: unique (store_id, os), os and monetization domains
SELECT pg_temp.expect_ok(
  $q$INSERT INTO apps (store_id, os, name, monetization) VALUES ('com.acme.game', 'android', 'Acme', 'hybrid')$q$,
  'apps insert android');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO apps (store_id, os, name, monetization) VALUES ('com.acme.game', 'ios', 'Acme', 'iap')$q$,
  'apps same store id other os');
SELECT pg_temp.expect_error(
  $q$INSERT INTO apps (store_id, os, name, monetization) VALUES ('com.acme.game', 'android', 'Dup', 'iaa')$q$,
  '23505', 'apps unique (store_id, os)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO apps (store_id, os, name, monetization) VALUES ('com.acme.x', 'windows', 'X', 'iaa')$q$,
  '23514', 'apps os domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO apps (store_id, os, name, monetization) VALUES ('com.acme.y', 'ios', 'Y', 'free')$q$,
  '23514', 'apps monetization domain');

-- apps.bundle_id: iOS only, unique, optional
SELECT pg_temp.expect_ok(
  $q$INSERT INTO apps (store_id, os, name, bundle_id) VALUES ('6450000001', 'ios', 'Bundle', 'com.acme.Bundle')$q$,
  'apps bundle_id on ios');
SELECT pg_temp.expect_error(
  $q$INSERT INTO apps (store_id, os, name, bundle_id) VALUES ('6450000002', 'ios', 'Bundle', 'com.acme.Bundle')$q$,
  '23505', 'apps bundle_id unique');
SELECT pg_temp.expect_error(
  $q$INSERT INTO apps (store_id, os, name, bundle_id) VALUES ('com.acme.z', 'android', 'Z', 'com.acme.z')$q$,
  '23514', 'apps bundle_id only on ios');
DELETE FROM apps WHERE store_id = '6450000001';

-- credentials and ad_accounts
INSERT INTO credentials (id, platform_code, kind, secret_enc, meta)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'meta', 'system_user_token', 'enc:v1:abc', '{"business_id": "1"}');
SELECT pg_temp.expect_error(
  $q$INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('nope', 'k', 'enc')$q$,
  '23503', 'credentials platform fk');
SELECT pg_temp.expect_error(
  $q$INSERT INTO credentials (platform_code, kind, secret_enc, status) VALUES ('meta', 'k', 'enc', 'weird')$q$,
  '23514', 'credentials status domain');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('adjust', 'api_token', 'enc')$q$,
  'credentials accept adjust');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('ads_management', 'api_key', 'enc')$q$,
  'credentials accept ads_management');

INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone, credential_id)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'meta', 'act_1', 'Acct 1', 'USD', 'Asia/Ho_Chi_Minh',
        '00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
     VALUES ('meta', 'act_1', 'Dup', 'USD', 'UTC')$q$,
  '23505', 'ad_accounts unique (platform_code, external_id)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
     VALUES ('google', 'act_1', 'Same external id other platform', 'USD', 'UTC')$q$,
  'ad_accounts same external_id other platform');
DO $$
BEGIN
  IF (SELECT is_tracked FROM ad_accounts WHERE external_id = 'act_1' AND platform_code = 'meta') THEN
    RAISE EXCEPTION 'FAIL ad_accounts: is_tracked must default to false (admin opts in)';
  END IF;
END $$;

-- campaigns: unique (platform_code, external_id), app_id nullable, app_mapping_source
INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, name, status)
VALUES ('00000000-0000-0000-0000-0000000000b1', 'meta', '00000000-0000-0000-0000-0000000000a1', 'cmp_1',
        'Same Name', 'ACTIVE');
DO $$
DECLARE
  src text;
BEGIN
  SELECT app_mapping_source INTO src FROM campaigns WHERE external_id = 'cmp_1';
  IF src IS DISTINCT FROM 'platform' THEN
    RAISE EXCEPTION 'FAIL campaigns: app_mapping_source default must be platform, got %', src;
  END IF;
  IF (SELECT app_id FROM campaigns WHERE external_id = 'cmp_1') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL campaigns: app_id must be nullable and default NULL';
  END IF;
END $$;
SELECT pg_temp.expect_error(
  $q$INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000a1', 'cmp_1', 'Other name', 'PAUSED')$q$,
  '23505', 'campaigns unique (platform_code, external_id)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000a1', 'cmp_2', 'Same Name', 'ACTIVE')$q$,
  'campaigns allow duplicate name (name is never a key)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status, app_mapping_source)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000a1', 'cmp_3', 'N', 'ACTIVE', 'guess')$q$,
  '23514', 'campaigns app_mapping_source domain');
SELECT pg_temp.expect_ok(
  $q$UPDATE campaigns SET app_id = (SELECT id FROM apps WHERE os = 'android'), app_mapping_source = 'manual'
     WHERE external_id = 'cmp_1'$q$,
  'campaigns manual app mapping');
SELECT pg_temp.expect_error(
  $q$UPDATE campaigns SET app_id = gen_random_uuid() WHERE external_id = 'cmp_1'$q$,
  '23503', 'campaigns app fk');

-- ad_sets, platform_media, creatives, ads
INSERT INTO ad_sets (id, campaign_id, external_id, name)
VALUES ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'set_1', 'Set');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ad_sets (campaign_id, external_id, name)
     VALUES ('00000000-0000-0000-0000-0000000000b1', 'set_1', 'Dup')$q$,
  '23505', 'ad_sets unique (campaign_id, external_id)');

INSERT INTO platform_media (id, platform_code, ad_account_id, external_ref, kind, thumbnail_url, phash)
VALUES ('00000000-0000-0000-0000-0000000000e1', 'meta', '00000000-0000-0000-0000-0000000000a1', 'vid_1', 'video',
        'https://cdn.example/t.jpg', 'a1b2c3d4e5f60718');
SELECT pg_temp.expect_error(
  $q$INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000a1', 'vid_1', 'video')$q$,
  '23505', 'platform_media unique (platform_code, ad_account_id, external_ref)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000a1', 'vid_2', 'gif')$q$,
  '23514', 'platform_media kind domain');

INSERT INTO ads (id, ad_set_id, campaign_id, external_id, name, platform_media_id, status)
VALUES ('00000000-0000-0000-0000-0000000000f1', NULL, '00000000-0000-0000-0000-0000000000b1', 'ad_1', 'Ad',
        '00000000-0000-0000-0000-0000000000e1', 'ACTIVE');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ads (campaign_id, external_id, name, status)
     VALUES ('00000000-0000-0000-0000-0000000000b1', 'ad_1', 'Dup', 'ACTIVE')$q$,
  '23505', 'ads unique (campaign_id, external_id)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ads (ad_set_id, campaign_id, external_id, name, status)
     VALUES ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'ad_2', 'Ad 2',
             'ACTIVE')$q$,
  'ads with ad_set');

-- creatives and creative_links
INSERT INTO creatives (id, display_name) VALUES ('00000000-0000-0000-0000-000000000011', 'Creative One');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO creative_links (creative_id, platform_media_id, source, confidence, decided_by)
     VALUES ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000e1', 'phash', 0.93, NULL)$q$,
  'creative_links insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
     VALUES ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000e1', 'phash', 0.5)$q$,
  '23505', 'creative_links unique (creative_id, platform_media_id)');
INSERT INTO platform_media (id, platform_code, ad_account_id, external_ref, kind)
VALUES ('00000000-0000-0000-0000-0000000000e2', 'meta', '00000000-0000-0000-0000-0000000000a1', 'vid_3', 'image');
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
     VALUES ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000e2', 'guess', 0.5)$q$,
  '23514', 'creative_links source domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
     VALUES ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000e2', 'phash', 1.5)$q$,
  '23514', 'creative_links confidence range');

-- adjust maps
SELECT pg_temp.expect_ok(
  $q$INSERT INTO adjust_app_map (app_id, adjust_app_token)
     VALUES ((SELECT id FROM apps WHERE os = 'android'), 'tok1')$q$,
  'adjust_app_map insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO adjust_app_map (app_id, adjust_app_token)
     VALUES ((SELECT id FROM apps WHERE os = 'ios'), 'tok1')$q$,
  '23505', 'adjust_app_map token unique');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO adjust_campaign_map (campaign_id, adjust_network, adjust_campaign_key)
     VALUES ('00000000-0000-0000-0000-0000000000b1', 'Facebook Installs', 'key (abc123)')$q$,
  'adjust_campaign_map insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO adjust_campaign_map (campaign_id, adjust_network, adjust_campaign_key)
     VALUES ((SELECT id FROM campaigns WHERE external_id = 'cmp_2'), 'Facebook Installs', 'key (abc123)')$q$,
  '23505', 'adjust_campaign_map unique (adjust_network, adjust_campaign_key)');

-- No key (primary key, unique constraint or foreign key) may include a campaign name column
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(format('%s.%s (%s)', c.conrelid::regclass, a.attname, c.conname), ', ') INTO offenders
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
  WHERE c.contype IN ('p', 'u', 'f')
    AND c.connamespace = 'public'::regnamespace
    AND a.attname IN ('name', 'campaign_name', 'display_name')
    -- A Cost Consumer's name is a label the operator picks for one internal service, not a name an ad platform can
    -- rename, so it may stay unique.
    AND c.conrelid <> 'cost_consumers'::regclass;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL name used as key: %', offenders;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
    WHERE i.indrelid = 'campaigns'::regclass AND i.indisunique AND a.attname = 'name'
  ) THEN
    RAISE EXCEPTION 'FAIL campaigns: a unique index uses name';
  END IF;
END $$;

-- Foreign key indexes for the common joins named in spec 9.2, and the Ad Platform ids Adjust names without a platform
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(rel, ', ') INTO missing
  FROM unnest(ARRAY['ads|campaign_id', 'ads|platform_media_id', 'platform_media|creative_id',
                    'campaigns|ad_account_id', 'campaigns|app_id', 'campaigns|external_id',
                    'ads|external_id', 'platform_media|external_ref',
                    'fact_cohort_daily|campaign_id']) AS rel
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indrelid = to_regclass(split_part(rel, '|', 1)) AND a.attname = split_part(rel, '|', 2)
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL missing leading-column index: %', missing;
  END IF;
END $$;

ROLLBACK;
\echo catalog schema checks passed
