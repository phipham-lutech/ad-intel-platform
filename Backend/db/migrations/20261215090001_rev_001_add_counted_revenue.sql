-- migrate:up
-- The money an App earns, as ROAS, LTV and the Score count it (ADR 0012). Ad Revenue counts as Adjust reports it. IAP
-- and Subscription Revenue count only for an App whose monetization has them, net of store fee, tax and refunds: Adjust
-- reports what the app sends through its SDK and never takes anything off.
-- See docs/research/2026-12-15-net-revenue-by-monetization.md.

CREATE TABLE app_revenue_settings (
  app_id uuid PRIMARY KEY REFERENCES apps(id) ON DELETE CASCADE,
  -- What the app sends to Adjust as revenue: the price with tax, the price without tax, or the proceeds it keeps.
  price_basis text NOT NULL DEFAULT 'gross_incl_tax'
    CHECK (price_basis IN ('gross_incl_tax', 'gross_excl_tax', 'net')),
  -- Blended VAT/GST of the App's countries, taken off a price that includes tax.
  tax_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate < 1),
  refund_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (refund_rate >= 0 AND refund_rate < 1),
  -- Set once someone checked that the app's Adjust revenue events are real purchases. Until then the IAP figure is not
  -- counted: on the first live apps it was their ad revenue sent again as revenue events.
  iap_verified boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app_revenue_settings IS
  'How the IAP and Subscription Revenue Adjust reports for an App becomes the money it keeps. No row: the defaults.';

-- The store fee on one revenue stream from a day on. Fees change by program (Small Business Program, the 15% tier),
-- by the USD 1M threshold of the developer account and by storefront rules, so each change is a row.
CREATE TABLE app_store_fees (
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  stream text NOT NULL CHECK (stream IN ('iap', 'sub')),
  effective_from date NOT NULL,
  rate numeric(5, 4) NOT NULL CHECK (rate >= 0 AND rate < 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, stream, effective_from)
);

COMMENT ON TABLE app_store_fees IS
  'Store fee per App and stream from effective_from on. No row: 30%, or 15% for an Android subscription.';

-- The share of a stream's reported revenue an App keeps. Pure arithmetic, so Postgres inlines it.
CREATE FUNCTION revenue_share(p_price_basis text, p_tax_rate numeric, p_refund_rate numeric, p_fee numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT (1 - p_refund_rate)
    * CASE p_price_basis WHEN 'net' THEN 1 ELSE 1 - p_fee END
    / CASE p_price_basis WHEN 'gross_incl_tax' THEN 1 + p_tax_rate ELSE 1 END
$$;

-- For each App, the spans of install days between two fee changes and the share of IAP and Subscription Revenue that
-- counts over each span; 0 for a stream that does not count. A stream counts when the App's monetization has it, and
-- IAP only once its revenue events were checked to be real purchases. A Cohort row joins its span by install day.
CREATE VIEW counted_revenue_shares AS
WITH changes AS (
  SELECT a.id AS app_id, '-infinity'::date AS day FROM apps a
  UNION
  SELECT f.app_id, f.effective_from FROM app_store_fees f
), spans AS (
  SELECT app_id, day AS valid_from,
         coalesce(lead(day) OVER (PARTITION BY app_id ORDER BY day), 'infinity'::date) AS valid_to
  FROM changes
)
SELECT sp.app_id, sp.valid_from, sp.valid_to,
  CASE WHEN a.monetization IN ('iap', 'hybrid') AND coalesce(s.iap_verified, false)
    THEN revenue_share(coalesce(s.price_basis, 'gross_incl_tax'), coalesce(s.tax_rate, 0),
                       coalesce(s.refund_rate, 0), iap_fee.rate)
    ELSE 0 END AS iap_share,
  CASE WHEN a.monetization IN ('sub', 'hybrid')
    THEN revenue_share(coalesce(s.price_basis, 'gross_incl_tax'), coalesce(s.tax_rate, 0),
                       coalesce(s.refund_rate, 0), sub_fee.rate)
    ELSE 0 END AS sub_share
FROM spans sp
JOIN apps a ON a.id = sp.app_id
LEFT JOIN app_revenue_settings s ON s.app_id = a.id
CROSS JOIN LATERAL (
  SELECT coalesce(
    (SELECT f.rate FROM app_store_fees f
     WHERE f.app_id = a.id AND f.stream = 'iap' AND f.effective_from <= sp.valid_from
     ORDER BY f.effective_from DESC LIMIT 1),
    0.30) AS rate
) iap_fee
CROSS JOIN LATERAL (
  SELECT coalesce(
    (SELECT f.rate FROM app_store_fees f
     WHERE f.app_id = a.id AND f.stream = 'sub' AND f.effective_from <= sp.valid_from
     ORDER BY f.effective_from DESC LIMIT 1),
    CASE a.os WHEN 'android' THEN 0.15 ELSE 0.30 END) AS rate
) sub_fee;

-- The revenue of one Cohort row that counts as money, given the shares of its span (NULL shares, for a row without
-- an App, count nothing but Ad Revenue). NULL (Pending) when a figure that counts is not in yet; a stream that does not
-- count never holds the row back. Rounded to 6 places so a sum stays within a Rust Decimal. Pure, so it is inlined.
CREATE FUNCTION counted_revenue(p_ad numeric, p_iap numeric, p_sub numeric, p_iap_share numeric, p_sub_share numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT round(
      p_ad
      + CASE WHEN coalesce(p_iap_share, 0) = 0 THEN 0 ELSE p_iap * p_iap_share END
      + CASE WHEN coalesce(p_sub_share, 0) = 0 THEN 0 ELSE p_sub * p_sub_share END,
      6)
$$;

-- migrate:down
DROP FUNCTION counted_revenue(numeric, numeric, numeric, numeric, numeric);
DROP VIEW counted_revenue_shares;
DROP FUNCTION revenue_share(text, numeric, numeric, numeric);
DROP TABLE app_store_fees;
DROP TABLE app_revenue_settings;
