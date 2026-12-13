import type { AppScope } from "./app-scope";
import type { QueryResultRow } from "pg";

// Satisfied by pg Pool, PoolClient and test doubles. The row type only describes the result, like pg's own query.
export interface Queryable {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  query<Row extends QueryResultRow>(text: string, values: unknown[]): Promise<{ rows: Row[] }>;
}

export const APP_SCOPE_PLACEHOLDER = "{app_scope}";

// The one way a repository reads rows that belong to an App. The query text must contain {app_scope} exactly once,
// where a condition on the App column belongs; it becomes `col = ANY($n::uuid[])`, TRUE (all Apps) or FALSE (none).
// The scope is a required argument, so a repository method cannot be written without deciding which Apps it serves,
// and a query that forgets the placeholder is rejected before it reaches the database.
export async function scopedQuery<Row extends QueryResultRow>(
  db: Queryable,
  scope: AppScope,
  appColumn: string,
  text: string,
  values: readonly unknown[] = [],
): Promise<Row[]> {
  const occurrences = text.split(APP_SCOPE_PLACEHOLDER).length - 1;
  if (occurrences !== 1) throw new Error(`scopedQuery: put ${APP_SCOPE_PLACEHOLDER} exactly once in the query`);
  const filter = scope.toSql(appColumn, values.length + 1);
  const result = await db.query<Row>(text.replace(APP_SCOPE_PLACEHOLDER, filter.clause), [...values, ...filter.params]);
  return result.rows;
}
