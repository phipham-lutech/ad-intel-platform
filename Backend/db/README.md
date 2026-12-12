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

## Tests

`db/tests/catalog.test.sh` starts a throwaway Postgres 17 (own compose project, port `POSTGRES_HOST_PORT`, default
55432), applies every migration, runs `db/tests/catalog.test.sql`, rolls every migration back and checks that no table
is left, then applies and tests once more. Run from `Backend/`: `bash db/tests/catalog.test.sh`.

`db/tests/eval.test.sh` does the same for the evaluation, creative, AI and IAM schema (`db/tests/eval.test.sql`), with
its own compose project (default `adintel-eval-test`) and port (default 55433).
