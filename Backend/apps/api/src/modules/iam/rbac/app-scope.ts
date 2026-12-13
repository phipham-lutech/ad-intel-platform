const COLUMN_PATTERN = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;

export interface SqlFilter {
  clause: string;
  params: unknown[];
}

// App Scope (FR-IAM-06) travels from the guard to every repository as this object. The constructor is private, so a
// scope can only come from the user's own record (AppScope.fromAssignment) or be widened explicitly with all().
// A repository that must filter by App takes an AppScope argument and builds its WHERE clause with toSql, so there is
// no code path that reads App data without saying which Apps it may see.
export class AppScope {
  private constructor(private readonly assigned: ReadonlySet<string> | null) {}

  static all(): AppScope {
    return new AppScope(null);
  }

  static only(appIds: Iterable<string>): AppScope {
    return new AppScope(new Set(appIds));
  }

  static fromAssignment(allApps: boolean, appIds: Iterable<string>): AppScope {
    return allApps ? AppScope.all() : AppScope.only(appIds);
  }

  get isAll(): boolean {
    return this.assigned === null;
  }

  // The explicitly assigned App ids, sorted. Empty for an all-Apps scope: check isAll first.
  get appIds(): readonly string[] {
    return this.assigned === null ? [] : [...this.assigned].sort();
  }

  // A record without an App (an Unmapped Campaign) is visible only to a scope that covers every App.
  allows(appId: string | null | undefined): boolean {
    if (this.assigned === null) return true;
    return appId !== null && appId !== undefined && this.assigned.has(appId);
  }

  filter<T>(rows: readonly T[], appIdOf: (row: T) => string | null | undefined): T[] {
    return rows.filter((row) => this.allows(appIdOf(row)));
  }

  // firstParam is the position of the placeholder this filter may use, so it can follow other bound parameters.
  toSql(column: string, firstParam = 1): SqlFilter {
    if (!COLUMN_PATTERN.test(column))
      throw new Error(`AppScope.toSql: column must be a plain identifier, got ${column}`);
    if (!Number.isInteger(firstParam) || firstParam < 1) throw new Error("AppScope.toSql: position must be 1 or more");
    if (this.assigned === null) return { clause: "TRUE", params: [] };
    if (this.assigned.size === 0) return { clause: "FALSE", params: [] };
    return { clause: `${column} = ANY($${String(firstParam)}::uuid[])`, params: [this.appIds] };
  }
}
