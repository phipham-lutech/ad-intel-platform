# Database migrations

Migrations are plain SQL files run by [dbmate](https://github.com/amacneil/dbmate). Postgres 17 is the target.

## Commands

Run from `Backend/` with the dev stack up (`docker compose up -d`):

```bash
bash scripts/dev-migrate.sh new add_example   # create db/migrations/<timestamp>_add_example.sql
bash scripts/dev-migrate.sh                   # dbmate up: apply pending migrations
bash scripts/dev-migrate.sh down              # dbmate down: roll back the last migration
bash scripts/dev-migrate.sh status            # applied and pending counts
```

`scripts/dev-migrate.sh` wraps `docker compose --profile migrate run --rm dbmate <command>`; the same commands work
directly with the dbmate CLI when `DATABASE_URL` and `DBMATE_MIGRATIONS_DIR=db/migrations` are set.
`dbmate up` fails with "no migration files found" on an empty directory, so the wrapper skips it in that case.

## File format

```sql
-- migrate:up
CREATE TABLE example (id uuid PRIMARY KEY);

-- migrate:down
DROP TABLE example;
```

Every migration has both an up and a down section. One concern per file. Never edit a migration that has been merged;
add a new one.

## Timestamp ranges

dbmate orders migrations by the numeric timestamp prefix (`YYYYMMDDHHMMSS`). Each schema task owns a reserved range so
parallel branches never collide and the foreign-key order is stable:

| Task    | Content                                                                             | Range                                |
| ------- | ----------------------------------------------------------------------------------- | ------------------------------------ |
| CTR-001 | Catalog and identity (apps, ad_platforms, ad_accounts, credentials, campaigns, ads) | `20261213000100` to `20261213000199` |
| CTR-002 | Fact, rollup, FX, watermark, partitions                                             | `20261213000200` to `20261213000299` |
| CTR-003 | Evaluation, creative, AI, IAM                                                       | `20261213000300` to `20261213000399` |

Later tasks use `20261213000400` and above, in the order they merge. Generate names with `dbmate new` and then rename the
timestamp prefix into the task range if the current date falls outside it.

## Fact tables and partitions

The five fact tables (`fact_delivery_hourly`, `fact_delivery_daily_reach`, `fact_cohort_daily`,
`fact_active_ad_revenue`, `fact_skan_daily`) are RANGE partitioned by month on `reporting_date`, `install_date` or
`postback_date`. Each partition is named `<table>_pYYYYMM`.

- **Out-of-range policy: reject.** There is no DEFAULT partition. An insert whose date has no partition fails with
  SQLSTATE 23514 (`no partition of relation ... found for row`). A DEFAULT partition would hide a missing partition
  until it is large and every later partition creation has to scan it. Failing loudly makes the writer retry after the
  partition exists.
- **Creating partitions.** `ensure_fact_partitions(from_date, to_date)` creates every missing monthly partition of all
  five tables that covers the range and returns how many it created. It is idempotent and safe to call concurrently.
  A writer calls it for the date range of a batch before `COPY`. `ensure_fact_partitions_ahead(months_ahead)` covers the
  current Reporting Date month and the following `months_ahead` months (default two); schedule it at least monthly. The
  migration creates the three previous months (90 day backfill, 60 day cohort window) and the next two.
- **Locking.** Creating a partition takes a short `ACCESS EXCLUSIVE` lock on its fact table. The function sets
  `lock_timeout` to 10 s so it fails instead of queueing writers behind a long transaction; the caller retries.
- **Money** is `NUMERIC`: amounts `numeric(24, 6)`, `fx_rate_applied` and `fx_daily_rates.rate` `numeric(20, 8)`.
  `fx_rate_applied` is Original Currency units per 1 USD, so `spend_usd = spend_original / fx_rate_applied`.
- **Retention.** Fact stays in Postgres for at least 13 months; an old partition can be detached and archived with
  `ALTER TABLE ... DETACH PARTITION` without touching the others.

`db/tests/fact.test.sh` starts its own Postgres 17 (compose project `adintel-fact-test`, port `POSTGRES_HOST_PORT`,
default 55433), applies every migration, runs `fact.test.sql` (constraints, partition routing, rejection, the
partition functions, indexes), loads about 1.05M rows with `fact.sample.sql`, runs `fact.explain.sql` (the Cost Export
query must use Index Only Scan with no heap fetch and prune to the months in range), rolls every migration back and
checks that no table or function is left, then applies and tests once more. `SKIP_SAMPLE=1` skips the 1M row load.
Run from `Backend/`: `bash db/tests/fact.test.sh`.

## Tests

`db/tests/catalog.test.sh` starts a throwaway Postgres 17 (own compose project, port `POSTGRES_HOST_PORT`, default
55432), applies every migration, runs `db/tests/catalog.test.sql`, rolls every migration back and checks that no table
is left, then applies and tests once more. Run from `Backend/`: `bash db/tests/catalog.test.sh`.

`db/tests/eval.test.sh` does the same for the evaluation, creative, AI and IAM schema (`db/tests/eval.test.sql`), with
its own compose project (default `adintel-eval-test`) and port (default 55433).
