import { Client } from "pg";

// Suites that change shared rows such as security_settings hold this advisory lock so that Jest workers run them
// one at a time against the same database.
const DATABASE_TEST_LOCK_KEY = 4_100_100_001;

// Hooks that wait for the lock can block for as long as another suite holds it, well past the 5 s Jest default.
export const DATABASE_HOOK_TIMEOUT_MS = 120_000;

export interface DatabaseTestLock {
  release(): Promise<void>;
}

export async function acquireDatabaseTestLock(connectionString: string): Promise<DatabaseTestLock> {
  const client = new Client({ connectionString });
  await client.connect();
  await client.query("SELECT pg_advisory_lock($1)", [DATABASE_TEST_LOCK_KEY]);
  return {
    async release() {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [DATABASE_TEST_LOCK_KEY]);
      } finally {
        await client.end();
      }
    },
  };
}
