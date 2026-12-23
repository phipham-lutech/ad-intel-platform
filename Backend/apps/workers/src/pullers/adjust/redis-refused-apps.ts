import type { AdjustRefusedApps } from "./ports";
import type { Redis } from "ioredis";

export const REFUSED_APP_KEY_PREFIX = "adjust:refused-app";

// An app Adjust refuses (deleted, or the API token lost access to it) rarely comes back within the hour, and asking for
// it again costs a split of its group: with mmp-today every 15 minutes that is 24 wasted splits per app in six hours.
// Six hours still lets an app whose access was restored rejoin its group within the same working day, without anyone
// clearing a flag by hand.
export const REFUSED_APP_TTL_SECONDS = 6 * 60 * 60;

export interface RedisAdjustRefusedAppsOptions {
  prefix?: string;
  ttlSeconds?: number;
}

// One key per credential and app token, whatever the profile or kind of the pull that saw the refusal: Adjust refuses
// an app it cannot read for every report. Replacing the credential changes the key, so the new API token tries every
// app at once. The key's expiry is the memory, so nothing has to sweep old entries.
export class RedisAdjustRefusedApps implements AdjustRefusedApps {
  private readonly prefix: string;
  private readonly ttlSeconds: number;

  constructor(
    private readonly redis: Redis,
    options: RedisAdjustRefusedAppsOptions = {},
  ) {
    this.prefix = options.prefix ?? REFUSED_APP_KEY_PREFIX;
    this.ttlSeconds = options.ttlSeconds ?? REFUSED_APP_TTL_SECONDS;
  }

  async refused(credentialKey: string, appTokens: readonly string[]): Promise<Set<string>> {
    if (appTokens.length === 0) {
      return new Set();
    }
    const values = await this.redis.mget(appTokens.map((appToken) => this.keyOf(credentialKey, appToken)));
    return new Set(appTokens.filter((_, index) => values[index] !== null));
  }

  async remember(credentialKey: string, appTokens: readonly string[]): Promise<void> {
    if (appTokens.length === 0) {
      return;
    }
    // The value is when the refusal was seen, for whoever reads the key while looking into a missing app.
    const seenAt = new Date().toISOString();
    const pipeline = this.redis.pipeline();
    for (const appToken of appTokens) {
      pipeline.set(this.keyOf(credentialKey, appToken), seenAt, "EX", this.ttlSeconds);
    }
    // A pipeline reports a failed command in its results instead of rejecting.
    const failed = (await pipeline.exec())?.find(([error]) => error !== null)?.[0];
    if (failed) {
      throw failed;
    }
  }

  private keyOf(credentialKey: string, appToken: string): string {
    return `${this.prefix}:${credentialKey}:${appToken}`;
  }
}
