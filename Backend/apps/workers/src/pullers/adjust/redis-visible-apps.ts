import { AdjustClient, type FetchLike } from "@adintel/platform-clients";
import { z } from "zod";

import type { AdjustVisibleApps } from "./ports";
import type { Redis } from "ioredis";

export const VISIBLE_APPS_KEY_PREFIX = "adjust:visible-apps";

// filters_data answered 2.7 MB in 5 seconds in the spike, too heavy to ask for on every pull. Fifteen minutes is one
// mmp-today period: a group is checked against a list at most this old before its call.
export const VISIBLE_APPS_TTL_SECONDS = 15 * 60;

// How old a list may be when a pull asks for a fresh one, after an app came back from a group call with no rows. Under
// this age the cached list answers, so the pulls of one burst share a single extra listing per credential.
export const VISIBLE_APPS_MIN_AGE_SECONDS = 60;

const cachedSchema = z.object({ listedAt: z.number(), apps: z.array(z.string()) });

interface Listed {
  listedAt: number;
  apps: Set<string>;
}

export interface RedisAdjustVisibleAppsOptions {
  fetch?: FetchLike;
  prefix?: string;
  ttlSeconds?: number;
  minAgeSeconds?: number;
  now?: () => number;
}

function parseCached(value: string): Listed | null {
  try {
    const parsed = cachedSchema.safeParse(JSON.parse(value));
    return parsed.success ? { listedAt: parsed.data.listedAt, apps: new Set(parsed.data.apps) } : null;
  } catch {
    return null;
  }
}

// One key per credential holding the app tokens filters_data listed and when they were listed, shared by every worker.
// Replacing the credential changes the key, so the new API token's list is read at once. The key's expiry is the
// refresh; nothing has to sweep old lists. A failed listing is not cached: the pull throws and its retry asks again.
export class RedisAdjustVisibleApps implements AdjustVisibleApps {
  private readonly client: AdjustClient;
  private readonly prefix: string;
  private readonly ttlSeconds: number;
  private readonly minAgeMs: number;
  private readonly now: () => number;
  // The pulls of one tick start together; on a miss they share one listing instead of each asking Adjust.
  private readonly listing = new Map<string, Promise<Set<string>>>();

  constructor(
    private readonly redis: Redis,
    options: RedisAdjustVisibleAppsOptions = {},
  ) {
    this.client = new AdjustClient(options.fetch === undefined ? {} : { fetch: options.fetch });
    this.prefix = options.prefix ?? VISIBLE_APPS_KEY_PREFIX;
    this.ttlSeconds = options.ttlSeconds ?? VISIBLE_APPS_TTL_SECONDS;
    this.minAgeMs = (options.minAgeSeconds ?? VISIBLE_APPS_MIN_AGE_SECONDS) * 1000;
    this.now = options.now ?? Date.now;
  }

  visible(credentialKey: string, apiToken: string): Promise<Set<string>> {
    return this.read(credentialKey, apiToken, Number.POSITIVE_INFINITY);
  }

  fresh(credentialKey: string, apiToken: string): Promise<Set<string>> {
    return this.read(credentialKey, apiToken, this.minAgeMs);
  }

  private async read(credentialKey: string, apiToken: string, maxAgeMs: number): Promise<Set<string>> {
    const key = `${this.prefix}:${credentialKey}`;
    const cached = await this.redis.get(key);
    const listed = cached === null ? null : parseCached(cached);
    if (listed !== null && this.now() - listed.listedAt < maxAgeMs) {
      return listed.apps;
    }
    const pending = this.listing.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const listing = this.list(key, apiToken).finally(() => this.listing.delete(key));
    this.listing.set(key, listing);
    return listing;
  }

  // The time is taken before the call: the list is at least as recent as the moment it was asked for.
  private async list(key: string, apiToken: string): Promise<Set<string>> {
    const listedAt = this.now();
    const apps = (await this.client.listApps(apiToken)).map((listing) => listing.appToken);
    await this.redis.set(key, JSON.stringify({ listedAt, apps }), "EX", this.ttlSeconds);
    return new Set(apps);
  }
}
