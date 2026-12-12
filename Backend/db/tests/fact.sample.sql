-- Loads about 1M rows into fact_delivery_hourly and the matching rollup so the Cost Export plan can be checked.
-- 6 apps x 2 OS x 10 ads x 24 hours x 365 days of 2026 = 1,051,200 rows. Not wrapped in a transaction: the caller
-- needs the rows committed to run VACUUM before EXPLAIN.
\set ON_ERROR_STOP on

SELECT ensure_fact_partitions(date '2026-01-01', date '2026-12-31');

INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone)
VALUES ('00000000-0000-0000-0000-00000000ee00', 'meta', 'act_sample', 'Sample', 'USD', 'Asia/Ho_Chi_Minh');

INSERT INTO apps (id, bundle_id, os, name, monetization)
SELECT ('00000000-0000-0000-0000-0000000e' || lpad(a::text, 2, '0') || lpad(o::text, 2, '0'))::uuid,
       'com.sample.app' || a, CASE o WHEN 1 THEN 'android' ELSE 'ios' END, 'Sample ' || a, 'hybrid'
FROM generate_series(1, 6) AS a, generate_series(1, 2) AS o;

INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status)
SELECT app.id, 'meta', '00000000-0000-0000-0000-00000000ee00', 'cmp_' || app.id, app.id, 'Sample', 'ACTIVE'
FROM apps app
WHERE app.bundle_id LIKE 'com.sample.app%';

INSERT INTO ads (id, campaign_id, external_id, name, status)
SELECT ('00000000-0000-0000-0000-' || right(app.id::text, 8) || lpad(n::text, 4, '0'))::uuid,
       app.id, 'ad_' || n, 'Sample', 'ACTIVE'
FROM apps app, generate_series(1, 10) AS n
WHERE app.bundle_id LIKE 'com.sample.app%';

INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
  spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks, all_clicks, observed_at)
SELECT d::date, h, ad.id, ad.campaign_id, app.id, app.os, 'meta',
       round((1 + (h * 7 + extract(doy FROM d)::int % 13))::numeric, 6), 'USD', 1,
       round((1 + (h * 7 + extract(doy FROM d)::int % 13))::numeric, 6),
       100 + h, 5 + h % 4, 8 + h % 4, d + make_interval(hours => h)
FROM generate_series(date '2026-01-01', date '2026-12-31', interval '1 day') AS d
CROSS JOIN generate_series(0, 23) AS h
JOIN ads ad ON ad.external_id LIKE 'ad\_%'
JOIN campaigns c ON c.id = ad.campaign_id AND c.external_id LIKE 'cmp\_%'
JOIN apps app ON app.id = c.app_id AND app.bundle_id LIKE 'com.sample.app%';

INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, impressions,
  link_clicks)
SELECT reporting_date, reporting_hour, app_id, os, platform_code, sum(spend_usd), sum(impressions), sum(link_clicks)
FROM fact_delivery_hourly
GROUP BY reporting_date, reporting_hour, app_id, os, platform_code;

VACUUM (ANALYZE) fact_delivery_hourly;
VACUUM (ANALYZE) agg_app_hourly_spend;
