import { AsyncLocalStorage } from "node:async_hooks";

import type { FetchLike } from "@adintel/platform-clients";

export interface CredentialRequests {
  credentialId: string;
  day: string;
  requests: number;
}

export interface CredentialRequestSink {
  add(rows: readonly CredentialRequests[]): Promise<void>;
}

export interface CredentialRequestsSql {
  query(text: string, values: unknown[]): Promise<unknown>;
}

const FLUSH_EVERY_MS = 15_000;
const UTC7_OFFSET_MS = 7 * 3_600_000;

const active = new AsyncLocalStorage<string>();

// Every counted fetch inside the task belongs to this credential. One platform client serves many credentials at the
// same time, so the credential travels with the call and not with the client.
export function asCredential<T>(credentialId: string, task: () => Promise<T>): Promise<T> {
  return active.run(credentialId, task);
}

export function currentCredentialId(): string | null {
  return active.getStore() ?? null;
}

// The join drops credentials deleted since they were counted, so one of them cannot fail the whole batch. The order is
// fixed because several worker processes may write the same rows at once.
const ADD_SQL = `
INSERT INTO credential_request_days (credential_id, day, requests)
SELECT c.id, counted.day, counted.requests
FROM unnest($1::uuid[], $2::date[], $3::bigint[]) AS counted(credential_id, day, requests)
JOIN credentials c ON c.id = counted.credential_id
ORDER BY c.id, counted.day
ON CONFLICT (credential_id, day) DO UPDATE SET requests = credential_request_days.requests + EXCLUDED.requests`;

export class PgCredentialRequestSink implements CredentialRequestSink {
  constructor(private readonly sql: CredentialRequestsSql) {}

  async add(rows: readonly CredentialRequests[]): Promise<void> {
    await this.sql.query(ADD_SQL, [
      rows.map((row) => row.credentialId),
      rows.map((row) => row.day),
      rows.map((row) => row.requests),
    ]);
  }
}

export interface CredentialRequestCounterOptions {
  warn: (message: string, error: unknown) => void;
  fetch?: FetchLike;
  now?: () => number;
  flushEveryMs?: number;
}

// Counts the requests sent with each credential and adds them to the stored days every few seconds. It sits at the
// fetch, so a retry inside a platform client counts too: the platform sees it as one more request.
export class CredentialRequestCounter {
  private pending = new Map<string, CredentialRequests>();
  private timer: NodeJS.Timeout | undefined;
  private flushing: Promise<void> = Promise.resolve();
  private readonly send: FetchLike;
  private readonly now: () => number;

  constructor(
    private readonly sink: CredentialRequestSink,
    private readonly options: CredentialRequestCounterOptions,
  ) {
    this.send = options.fetch ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? Date.now;
  }

  fetchFor(credentialId: () => string | null = currentCredentialId): FetchLike {
    return (url, init) => {
      const id = credentialId();
      if (id !== null) this.count(id, 1, new Date(this.now() + UTC7_OFFSET_MS).toISOString().slice(0, 10));
      return this.send(url, init);
    };
  }

  start(): void {
    this.timer ??= setInterval(() => {
      void this.flush();
    }, this.options.flushEveryMs ?? FLUSH_EVERY_MS).unref();
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.flush();
  }

  // The numbers are only shown to people, so failing to store them must not fail a pull: they wait for the next flush.
  flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      if (this.pending.size === 0) return;
      const rows = [...this.pending.values()];
      this.pending = new Map();
      try {
        await this.sink.add(rows);
      } catch (error) {
        for (const row of rows) this.count(row.credentialId, row.requests, row.day);
        this.options.warn("could not store the request counts of the credentials", error);
      }
    });
    return this.flushing;
  }

  private count(credentialId: string, requests: number, day: string): void {
    const key = `${credentialId} ${day}`;
    const counted = this.pending.get(key);
    if (counted === undefined) this.pending.set(key, { credentialId, day, requests });
    else counted.requests += requests;
  }
}
