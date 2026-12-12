-- migrate:up
CREATE TABLE fx_daily_rates (
  rate_date date NOT NULL,
  source_currency text NOT NULL CHECK (source_currency ~ '^[A-Z]{3}$'),
  target_currency text NOT NULL CHECK (target_currency ~ '^[A-Z]{3}$'),
  rate numeric(20, 8) NOT NULL CHECK (rate > 0),
  provider text NOT NULL CHECK (provider <> ''),
  is_override boolean NOT NULL DEFAULT false,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rate_date, source_currency, target_currency, is_override),
  CONSTRAINT fx_daily_rates_currencies_differ_check CHECK (source_currency <> target_currency)
);

COMMENT ON TABLE fx_daily_rates IS
  'Official FX Rate per Reporting Date: target_currency units per 1 source_currency (USD to VND = 25420 means 1 USD = '
  '25420 VND). A day with no row uses Provisional FX, resolved by the reader from the latest earlier date, and is '
  'never stored here.';
COMMENT ON COLUMN fx_daily_rates.is_override IS
  'Admin override. It lives beside the provider row of the same day, so the daily job can never overwrite it.';

CREATE INDEX fx_daily_rates_pair_date_idx ON fx_daily_rates (source_currency, target_currency, rate_date DESC);

CREATE VIEW fx_effective_rates AS
SELECT DISTINCT ON (rate_date, source_currency, target_currency)
  rate_date, source_currency, target_currency, rate, provider, is_override, fetched_at
FROM fx_daily_rates
ORDER BY rate_date, source_currency, target_currency, is_override DESC;

COMMENT ON VIEW fx_effective_rates IS
  'One rate per day and currency pair: the admin override when present, otherwise the provider rate.';

-- migrate:down
DROP VIEW fx_effective_rates;
DROP TABLE fx_daily_rates;
