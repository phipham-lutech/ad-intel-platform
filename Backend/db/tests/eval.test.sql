-- Evaluation, creative, AI and IAM schema checks. Runs inside one transaction that is rolled back at the end.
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

-- All tables and the view exist
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO missing
  FROM unnest(ARRAY['formula_versions', 'evaluations', 'label_history', 'creative_attributes', 'naming_conventions',
                    'lift_results', 'insights', 'ai_runs', 'recommendations', 'ai_budgets', 'users', 'roles',
                    'role_permissions', 'user_permission_overrides', 'user_app_scope', 'audit_log', 'api_keys',
                    'security_settings', 'creative_attributes_effective']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL tables: missing %', missing;
  END IF;
END $$;

-- Fixtures from the catalog schema
INSERT INTO apps (id, store_id, os, name, monetization)
VALUES ('00000000-0000-0000-0000-0000000000a0', 'com.acme.eval', 'android', 'Acme Eval', 'hybrid'),
       ('00000000-0000-0000-0000-0000000000a9', 'com.acme.eval', 'ios', 'Acme Eval iOS', 'hybrid');
INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'meta', 'act_eval', 'Acct', 'USD', 'UTC');
INSERT INTO creatives (id, display_name)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'Creative 1'),
       ('00000000-0000-0000-0000-0000000000c2', 'Creative 2'),
       ('00000000-0000-0000-0000-0000000000c3', 'Creative 3');
INSERT INTO roles (id, code, name) VALUES ('00000000-0000-0000-0000-0000000000f1', 'analyst', 'Analyst');
INSERT INTO users (id, email, display_name, password_hash, role_id)
VALUES ('00000000-0000-0000-0000-0000000000e1', 'a@example.test', 'A', 'scrypt$x',
        '00000000-0000-0000-0000-0000000000f1');

-- IAM: roles, permissions, overrides, app scope
SELECT pg_temp.expect_error(
  $q$INSERT INTO roles (code, name) VALUES ('analyst', 'Dup')$q$, '23505', 'roles unique code');
SELECT pg_temp.expect_error(
  $q$INSERT INTO role_permissions (role_id, permission) VALUES ('00000000-0000-0000-0000-0000000000f1', 'bad')$q$,
  '23514', 'role_permissions feature.action format');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO role_permissions (role_id, permission)
     VALUES ('00000000-0000-0000-0000-0000000000f1', 'creatives.edit_attributes')$q$,
  'role_permissions insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO users (email, display_name, password_hash, role_id)
     VALUES ('a@example.test', 'Dup', 'x', '00000000-0000-0000-0000-0000000000f1')$q$,
  '23505', 'users unique email');
SELECT pg_temp.expect_error(
  $q$INSERT INTO users (email, display_name, password_hash, role_id)
     VALUES ('Upper@Example.test', 'Up', 'x', '00000000-0000-0000-0000-0000000000f1')$q$,
  '23514', 'users email must be lowercase');
SELECT pg_temp.expect_error(
  $q$INSERT INTO users (email, display_name, password_hash, role_id)
     VALUES ('n@example.test', 'N', 'x', gen_random_uuid())$q$,
  '23503', 'users role fk');
SELECT pg_temp.expect_error(
  $q$INSERT INTO users (email, display_name, password_hash, role_id, totp_enabled_at)
     VALUES ('t@example.test', 'T', 'x', '00000000-0000-0000-0000-0000000000f1', now())$q$,
  '23514', 'users totp enabled needs a secret');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO user_permission_overrides (user_id, permission, effect)
     VALUES ('00000000-0000-0000-0000-0000000000e1', 'creatives.merge_split', 'grant')$q$,
  'override grant');
SELECT pg_temp.expect_error(
  $q$INSERT INTO user_permission_overrides (user_id, permission, effect)
     VALUES ('00000000-0000-0000-0000-0000000000e1', 'creatives.merge_split', 'revoke')$q$,
  '23505', 'override unique per user and permission');
SELECT pg_temp.expect_error(
  $q$INSERT INTO user_permission_overrides (user_id, permission, effect)
     VALUES ('00000000-0000-0000-0000-0000000000e1', 'fx.override', 'allow')$q$,
  '23514', 'override effect domain');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO user_app_scope (user_id, app_id)
     VALUES ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a0')$q$,
  'user_app_scope insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO user_app_scope (user_id, app_id)
     VALUES ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a0')$q$,
  '23505', 'user_app_scope unique');

-- security settings seed, api keys, audit log
DO $$
BEGIN
  IF (SELECT value FROM security_settings WHERE key = 'require_2fa_all') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'FAIL security_settings: require_2fa_all must default to false';
  END IF;
END $$;
SELECT pg_temp.expect_ok(
  $q$INSERT INTO api_keys (name, key_prefix, key_hash, all_apps) VALUES ('cost consumer', 'ak_1234', 'hash1', true)$q$,
  'api_keys insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO api_keys (name, key_prefix, key_hash, all_apps) VALUES ('dup', 'ak_5678', 'hash1', true)$q$,
  '23505', 'api_keys unique hash');
SELECT pg_temp.expect_error(
  $q$INSERT INTO api_keys (name, key_prefix, key_hash) VALUES ('no scope', 'ak_9', 'hash2')$q$,
  '23514', 'api_keys needs all_apps or a non-empty app list');
SELECT pg_temp.expect_error(
  $q$INSERT INTO api_keys (name, key_prefix, key_hash, all_apps, status)
     VALUES ('revoked', 'ak_9', 'hash3', true, 'revoked')$q$,
  '23514', 'api_keys revoked needs revoked_at');
INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, before, after)
VALUES ('00000000-0000-0000-0000-0000000000e1', 'update', 'formula_version', 'x', '{"a": 1}', '{"a": 2}');
SELECT pg_temp.expect_error($q$UPDATE audit_log SET action = 'tamper'$q$, '23001', 'audit_log update rejected');
SELECT pg_temp.expect_error($q$DELETE FROM audit_log$q$, '23001', 'audit_log delete rejected');
SELECT pg_temp.expect_error($q$TRUNCATE audit_log$q$, '23001', 'audit_log truncate rejected');

-- formula_versions: weights validation
SELECT pg_temp.expect_error(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android',
             '{"rev": 0.5, "acq": 0.2, "conv": 0.15, "ret": 0.1, "stab": 0.1, "trust": 0.1}', '{}')$q$,
  '23514', 'formula weights must sum to 1');
SELECT pg_temp.expect_error(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android', '{"rev": 1}', '{}')$q$,
  '23514', 'formula weights need all six keys');
SELECT pg_temp.expect_error(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android',
             '{"rev": "0.35", "acq": 0.2, "conv": 0.15, "ret": 0.1, "stab": 0.1, "trust": 0.1}', '{}')$q$,
  '23514', 'formula weights must be numbers');
SELECT pg_temp.expect_error(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android',
             '{"rev": 1.2, "acq": -0.2, "conv": 0, "ret": 0, "stab": 0, "trust": 0}', '{}')$q$,
  '23514', 'formula weights must be non-negative');

INSERT INTO formula_versions (id, app_id, os, weights, thresholds, status, created_by)
VALUES ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a0', 'android',
        '{"rev": 0.35, "acq": 0.20, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}',
        '{"good_score": 70}', 'draft', '00000000-0000-0000-0000-0000000000e1');

-- draft is editable
SELECT pg_temp.expect_ok(
  $q$UPDATE formula_versions SET thresholds = '{"good_score": 72}' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  'draft formula is editable');
SELECT pg_temp.expect_ok(
  $q$UPDATE formula_versions SET status = 'active' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  'draft formula activates');
DO $$
BEGIN
  IF (SELECT activated_at FROM formula_versions WHERE id = '00000000-0000-0000-0000-0000000000d1') IS NULL THEN
    RAISE EXCEPTION 'FAIL formula_versions: activation must stamp activated_at';
  END IF;
END $$;

-- active is frozen
SELECT pg_temp.expect_error(
  $q$UPDATE formula_versions
     SET weights = '{"rev": 0.30, "acq": 0.25, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}'
     WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'active formula: weights UPDATE blocked');
SELECT pg_temp.expect_error(
  $q$UPDATE formula_versions SET thresholds = '{"good_score": 99}' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'active formula: thresholds UPDATE blocked');
SELECT pg_temp.expect_error(
  $q$UPDATE formula_versions SET os = 'ios' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'active formula: os UPDATE blocked');
SELECT pg_temp.expect_error(
  $q$UPDATE formula_versions SET status = 'draft' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'active formula cannot go back to draft');
SELECT pg_temp.expect_error(
  $q$DELETE FROM formula_versions WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'active formula cannot be deleted');
SELECT pg_temp.expect_error(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds, status)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android',
             '{"rev": 0.35, "acq": 0.20, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}', '{}', 'active')$q$,
  '23505', 'one active formula per app and os');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds, status)
     VALUES ('00000000-0000-0000-0000-0000000000a9', 'ios',
             '{"rev": 0.35, "acq": 0.20, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}', '{}', 'active')$q$,
  'active formula for another app and os');

-- active can be retired, retired is frozen
SELECT pg_temp.expect_ok(
  $q$UPDATE formula_versions SET status = 'retired' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  'active formula retires');
SELECT pg_temp.expect_error(
  $q$UPDATE formula_versions SET status = 'active' WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'retired formula is frozen');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO formula_versions (app_id, os, weights, thresholds, status)
     VALUES ('00000000-0000-0000-0000-0000000000a0', 'android',
             '{"rev": 0.30, "acq": 0.25, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}', '{}', 'active')$q$,
  'new active formula after the old one retired');

-- evaluations
INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, name, status)
VALUES ('00000000-0000-0000-0000-0000000000b1', 'meta', '00000000-0000-0000-0000-0000000000a1', 'cmp_eval', 'C',
        'ACTIVE');

SELECT pg_temp.expect_ok(
  $q$INSERT INTO evaluations (id, eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, data_trust, inputs_hash)
     VALUES ('00000000-0000-0000-0000-00000000e001', '2026-12-10', 'campaign', '00000000-0000-0000-0000-0000000000b1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'app|android|meta|d7|campaign', 12, 74.5, 'candidate', 91.2, 'h1')$q$,
  'evaluation insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-10', 'campaign', '00000000-0000-0000-0000-0000000000b1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 12, 50, 'candidate', 'h2')$q$,
  '23505', 'evaluation unique (eval_date, level, subject_id, app_id, os, platform_code)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-11', 'campaign', '00000000-0000-0000-0000-0000000000b1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 12, 50, 'candidate', 'h2')$q$,
  'evaluation same subject next day');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-10', 'campaign', '00000000-0000-0000-0000-0000000000b1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd9', '00000000-0000-0000-0000-0000000000d1',
       'k', 12, 50, 'candidate', 'h3')$q$,
  '23514', 'evaluation cohort_age domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-12', 'creative', '00000000-0000-0000-0000-0000000000c1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 3, 80, 'candidate', 'h4')$q$,
  '23514', 'peer group below 5 has no score and stays learning');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-12', 'creative', '00000000-0000-0000-0000-0000000000c1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 3, NULL, 'learning', 'h4')$q$,
  'peer group below 5: NULL score and learning');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, platform_only, inputs_hash)
     VALUES ('2026-12-12', 'creative', '00000000-0000-0000-0000-0000000000c2',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 9, 90, 'winner', true, 'h5')$q$,
  '23514', 'platform_only evaluation cannot be winner');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, platform_only, inputs_hash)
     VALUES ('2026-12-12', 'campaign', '00000000-0000-0000-0000-0000000000b1',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 9, 60, 'candidate', true, 'h6')$q$,
  '23514', 'platform_only only exists at creative level');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, platform_only, inputs_hash)
     VALUES ('2026-12-12', 'creative', '00000000-0000-0000-0000-0000000000c2',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', '00000000-0000-0000-0000-0000000000d1',
       'k', 9, 72, 'candidate', true, 'h7')$q$,
  'platform_only creative evaluation capped at candidate');
SELECT pg_temp.expect_error(
  $q$INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age,
       formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)
     VALUES ('2026-12-13', 'creative', '00000000-0000-0000-0000-0000000000c2',
       '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', gen_random_uuid(),
       'k', 9, 72, 'candidate', 'h8')$q$,
  '23503', 'evaluation formula_version fk');
SELECT pg_temp.expect_error(
  $q$DELETE FROM formula_versions WHERE id = '00000000-0000-0000-0000-0000000000d1'$q$,
  '23001', 'retired formula cannot be deleted');

-- label_history
SELECT pg_temp.expect_ok(
  $q$INSERT INTO label_history (level, subject_id, app_id, os, platform_code, from_label, to_label, changed_on, reason)
     VALUES ('campaign', '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a0',
             'android', 'meta', NULL, 'learning', '2026-12-01', '{"rule": "initial"}')$q$,
  'label_history first label has NULL from_label');
SELECT pg_temp.expect_error(
  $q$INSERT INTO label_history (level, subject_id, app_id, os, platform_code, from_label, to_label, changed_on)
     VALUES ('campaign', '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a0',
             'android', 'meta', 'winner', 'winner', '2026-12-02')$q$,
  '23514', 'label_history must record a change');
SELECT pg_temp.expect_error(
  $q$INSERT INTO label_history (level, subject_id, app_id, os, platform_code, from_label, to_label, changed_on)
     VALUES ('campaign', '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a0',
             'android', 'meta', 'learning', 'candidate', '2026-12-01')$q$,
  '23505', 'label_history one change per unit per day');

-- creative_attributes and the effective view
INSERT INTO naming_conventions (id, ad_account_id, version, fields, status)
VALUES ('00000000-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-0000000000a1', 1,
        '{"separator": "_", "fields": ["format", "hook_type"]}', 'active');
SELECT pg_temp.expect_error(
  $q$INSERT INTO naming_conventions (ad_account_id, version, fields, status)
     VALUES ('00000000-0000-0000-0000-0000000000a1', 2, '{}', 'active')$q$,
  '23505', 'one active naming convention per ad account');
SELECT pg_temp.expect_error(
  $q$INSERT INTO naming_conventions (ad_account_id, version, fields)
     VALUES ('00000000-0000-0000-0000-0000000000a1', 1, '{}')$q$,
  '23505', 'naming convention unique (ad_account_id, version)');

-- creative 1: three sources for hook_type, expect manual
INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id, decided_by)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'hook_type', 'ai', 'question', 0.95, NULL, NULL),
       ('00000000-0000-0000-0000-0000000000c1', 'hook_type', 'naming', 'problem', 1,
        '00000000-0000-0000-0000-0000000000f9', NULL),
       ('00000000-0000-0000-0000-0000000000c1', 'hook_type', 'manual', 'ugc', 1, NULL,
        '00000000-0000-0000-0000-0000000000e1');
-- creative 1: enrichment beats naming and ai for format
INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'format', 'ai', 'image', 0.91, NULL),
       ('00000000-0000-0000-0000-0000000000c1', 'format', 'naming', 'static', 1,
        '00000000-0000-0000-0000-0000000000f9'),
       ('00000000-0000-0000-0000-0000000000c1', 'format', 'enrichment', 'video', 1, NULL);
-- creative 1: naming beats ai for cta
INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'cta', 'ai', 'install', 0.99, NULL),
       ('00000000-0000-0000-0000-0000000000c1', 'cta', 'naming', 'play', 1, '00000000-0000-0000-0000-0000000000f9');
-- creative 2: only ai with confidence 0.8
INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
VALUES ('00000000-0000-0000-0000-0000000000c2', 'hook_type', 'ai', 'reveal', 0.8);

DO $$
DECLARE
  rec record;
  n integer;
BEGIN
  SELECT source, value, confidence INTO rec FROM creative_attributes_effective
  WHERE creative_id = '00000000-0000-0000-0000-0000000000c1' AND attribute = 'hook_type';
  IF rec.source IS DISTINCT FROM 'manual' OR rec.value IS DISTINCT FROM 'ugc' THEN
    RAISE EXCEPTION 'FAIL effective view: three sources must resolve to manual, got % %', rec.source, rec.value;
  END IF;

  SELECT source, value INTO rec FROM creative_attributes_effective
  WHERE creative_id = '00000000-0000-0000-0000-0000000000c1' AND attribute = 'format';
  IF rec.source IS DISTINCT FROM 'enrichment' OR rec.value IS DISTINCT FROM 'video' THEN
    RAISE EXCEPTION 'FAIL effective view: enrichment must beat naming and ai, got % %', rec.source, rec.value;
  END IF;

  SELECT source, value INTO rec FROM creative_attributes_effective
  WHERE creative_id = '00000000-0000-0000-0000-0000000000c1' AND attribute = 'cta';
  IF rec.source IS DISTINCT FROM 'naming' OR rec.value IS DISTINCT FROM 'play' THEN
    RAISE EXCEPTION 'FAIL effective view: naming must beat ai, got % %', rec.source, rec.value;
  END IF;

  SELECT source, value, confidence INTO rec FROM creative_attributes_effective
  WHERE creative_id = '00000000-0000-0000-0000-0000000000c2' AND attribute = 'hook_type';
  IF rec.source IS DISTINCT FROM 'ai' OR rec.value IS DISTINCT FROM 'reveal' OR rec.confidence IS DISTINCT FROM 0.8 THEN
    RAISE EXCEPTION 'FAIL effective view: ai-only 0.8 must be returned with its confidence, got % % %',
      rec.source, rec.value, rec.confidence;
  END IF;

  SELECT count(*) INTO n FROM creative_attributes_effective WHERE creative_id = '00000000-0000-0000-0000-0000000000c1';
  IF n <> 3 THEN
    RAISE EXCEPTION 'FAIL effective view: expected one row per attribute (3), got %', n;
  END IF;
END $$;

SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
     VALUES ('00000000-0000-0000-0000-0000000000c1', 'hook_type', 'ai', 'dup', 0.9)$q$,
  '23505', 'creative_attributes unique per creative, attribute, source');
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
     VALUES ('00000000-0000-0000-0000-0000000000c3', 'colour', 'ai', 'red', 0.9)$q$,
  '23514', 'creative_attributes attribute domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
     VALUES ('00000000-0000-0000-0000-0000000000c3', 'cta', 'ai', 'x', 1.5)$q$,
  '23514', 'creative_attributes confidence range');
-- A naming row read from a name token without a convention (cre_010) has no version.
INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
VALUES ('00000000-0000-0000-0000-0000000000c3', 'aspect_ratio', 'naming', '9x16', 0.95);
DELETE FROM creative_attributes WHERE creative_id = '00000000-0000-0000-0000-0000000000c3';
SELECT pg_temp.expect_error(
  $q$INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id)
     VALUES ('00000000-0000-0000-0000-0000000000c3', 'cta', 'ai', 'x', 0.9, '00000000-0000-0000-0000-0000000000f9')$q$,
  '23514', 'only naming source carries naming_version_id');

-- lift_results
SELECT pg_temp.expect_ok(
  $q$INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value,
       with_n, without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high)
     VALUES ('2026-12-12', 'mmp', '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', 'hook_type',
             'ugc', 30, 40, 0.4, 0.2, 2, 1.1, 3.4)$q$,
  'lift_results mmp row');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value,
       with_n, without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high)
     VALUES ('2026-12-12', 'platform_only', '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7',
             'hook_type', 'ugc', 25, 35, 0.3, 0.25, 1.2, 0.8, 1.9)$q$,
  'lift_results platform_only stored apart from mmp');
SELECT pg_temp.expect_error(
  $q$INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value,
       with_n, without_n, win_rate_with, win_rate_without)
     VALUES ('2026-12-12', 'mmp', '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', 'hook_type',
             'ugc', 1, 1, 0.1, 0.1)$q$,
  '23505', 'lift_results unique per basis and dimensions');
SELECT pg_temp.expect_error(
  $q$INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value,
       with_n, without_n, win_rate_with, win_rate_without)
     VALUES ('2026-12-12', 'blended', '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', 'cta',
             'x', 1, 1, 0.1, 0.1)$q$,
  '23514', 'lift_results basis domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value,
       with_n, without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high)
     VALUES ('2026-12-12', 'mmp', '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'd7', 'cta',
             'x', 20, 20, 0.5, 0.5, 1, 2, 1)$q$,
  '23514', 'lift_results ci_low must not exceed ci_high');

-- ai_runs, insights, recommendations, ai_budgets
INSERT INTO ai_runs (id, purpose, provider, model, prompt_version, evidence_pack_hash, input_tokens, output_tokens,
                     cost_usd, latency_ms, verifier_result, attempts)
VALUES ('00000000-0000-0000-0000-0000000000aa', 'EVALUATION_EXPLAIN', 'gemini', 'm1', 'v1', 'sha256:x', 900, 200,
        0.0123, 1500, 'passed', 1);
SELECT pg_temp.expect_error(
  $q$INSERT INTO ai_runs (purpose, provider, model, prompt_version) VALUES ('CHAT', 'gemini', 'm', 'v1')$q$,
  '23514', 'ai_runs purpose domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ai_runs (purpose, provider, model, prompt_version, verifier_result)
     VALUES ('INSIGHT_DRAFT', 'openai', 'm', 'v1', 'maybe')$q$,
  '23514', 'ai_runs verifier_result domain');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO insights (statement_code, created_by_run)
     VALUES ('hook_lift', '00000000-0000-0000-0000-0000000000aa')$q$,
  'insight proposed');
SELECT pg_temp.expect_error(
  $q$INSERT INTO insights (statement_code, status) VALUES ('hook_lift', 'confirmed')$q$,
  '23514', 'confirmed insight needs reviewer');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO insights (statement_code, status, reviewed_by, reviewed_at)
     VALUES ('hook_lift', 'confirmed', '00000000-0000-0000-0000-0000000000e1', now())$q$,
  'insight confirmed with reviewer');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO recommendations (evaluation_id, ai_run_id, verdict, claims)
     VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000aa', 'hold',
             '[{"text_vi": "x", "evidence_ids": ["E1"]}]')$q$,
  'recommendation shown');
SELECT pg_temp.expect_error(
  $q$INSERT INTO recommendations (evaluation_id, ai_run_id, verdict)
     VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000aa', 'buy_more')$q$,
  '23514', 'recommendation verdict domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO recommendations (evaluation_id, ai_run_id, verdict, status)
     VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000aa', 'hold', 'accepted')$q$,
  '23514', 'decided recommendation needs decided_by');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO recommendations (evaluation_id, ai_run_id, verdict, status, decided_by)
     VALUES ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000aa', 'cut', 'rejected',
             '00000000-0000-0000-0000-0000000000e1')$q$,
  'recommendation rejected by a user');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('EVALUATION_EXPLAIN', 5)$q$, 'ai_budgets insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('EVALUATION_EXPLAIN', 6)$q$,
  '23505', 'ai_budgets one row per purpose');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ai_budgets (purpose, daily_usd_limit) VALUES ('INSIGHT_DRAFT', -1)$q$,
  '23514', 'ai_budgets non-negative');

ROLLBACK;
