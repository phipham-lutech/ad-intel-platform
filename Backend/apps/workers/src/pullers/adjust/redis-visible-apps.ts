import { AdjustClient, type FetchLike } from "@adintel/platform-clients";
import { z } from "zod";

import type { AdjustVisibleApps } from "./ports";
import type { Redis } from "ioredis";

export const VISIBLE_APPS_KEY_PREFIX = "adjust:visible-apps";

// filters_data answered 2.7 MB in 5 seconds in the spike, too heavy to ask for on every pull. Fifteen minutes is one
// mmp-today period: an app whose access is revoked is caught within one period, so at most one round of its pulls
// publishes the empty days a group call gives an app Adjust drops.
export const VISIBLE_APPS_TTL_SECONDS = 15 * 60;

const cachedSchema = z.array(z.string());

export interface RedisAdjustVisibleAppsOptions {
  fetch?: FetchLike;
  prefix?: string;
  ttlSeconds?: number;
}

function parseCached(value: string): Set<string> | null {
  try {
    const parsed = cachedSchema.safeParse(JSON.parse(value));
    return parsed.success ? new Set(parsed.data) : null;
  } catch {
    return null;
  }
}

// One key per credential holding the JSON array of the app tokens filters_data listed, shared by every worker.
// Replacing the credential changes the key, so the new API token's list is read at once. The key's expiry is the
// refresh; nothing has to sweep old lists. A failed listing is not cached: the pull throws and its retry asks again.
export class RedisAdjustVisibleApps implements AdjustVisibleApps {
  private readonly client: AdjustClient;
  private readonly prefix: string;
  private readonly ttlSeconds: number;
  // The pulls of one tick start together; on a miss they share one listing instead of each asking Adjust.
  private readonly listing = new Map<string, Promise<Set<string>>>();

  constructor(
    private readonly redis: Redis,
    options: RedisAdjustVisibleAppsOptions = {},
  ) {
    this.client = new AdjustClient(options.fetch === undefined ? {} : { fetch: options.fetch });
    this.prefix = options.prefix ?? VISIBLE_APPS_KEY_PREFIX;
    this.ttlSeconds = options.ttlSeconds ?? VISIBLE_APPS_TTL_SECONDS;
  }

  async visible(credentialKey: string, apiToken: string): Promise<Set<string>> {
    const key = `${this.prefix}:${credentialKey}`;
    const cached = await this.redis.get(key);
    const apps = cached === null ? null : parseCached(cached);
    if (apps !== null) {
      return apps;
    }
    const pending = this.listing.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const listed = this.list(key, apiToken).finally(() => this.listing.delete(key));
    this.listing.set(key, listed);
    return listed;
  }

  private async list(key: string, apiToken: string): Promise<Set<string>> {
    const appTokens = (await this.client.listApps(apiToken)).map((listing) => listing.appToken);
    await this.redis.set(key, JSON.stringify(appTokens), "EX", this.ttlSeconds);
    return new Set(appTokens);
  }
}
