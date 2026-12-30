import type { Redis } from "ioredis";

export interface BucketConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitConfig {
  default: BucketConfig;
  [platform: string]: BucketConfig;
}

export type ConsumeResult =
  { allowed: true } | { allowed: false; retryAfterMs: number; reason: "blocked" | "empty" | "reserved" };

// A quota several accounts spend from together. While its group is blocked, none of them gets a token.
export interface QuotaUse {
  group: string;
  // What the request costs of the daily quota. A next page costs nothing.
  operations: number;
}

export interface ConsumeOptions {
  reserveRatio?: number;
  quota?: QuotaUse;
  // Work that can wait: it leaves the rest of the daily quota to today's numbers.
  background?: boolean;
}

// The part of a known daily quota that background work may see spent before it stops. The rest is kept for today's
// numbers, and for the few requests that never pass this limiter (key checks, account discovery).
const BACKGROUND_QUOTA_SHARE = 0.8;
// The quota comes back little by little, as the requests of a day ago leave the window.
const RESERVED_RETRY_MS = 30 * 60_000;

// The operations of a group are counted in slots of 15 minutes. The 97 newest ones cover a rolling day.
const CONSUME_SCRIPT = `
local bucket = KEYS[1]
local block = KEYS[2]
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2]) / 1000
local cost = tonumber(ARGV[3])
local reserve = tonumber(ARGV[4])

local now = redis.call('TIME')
local now_ms = now[1] * 1000 + math.floor(now[2] / 1000)

local blocked_ms = redis.call('PTTL', block)
if KEYS[3] then
  blocked_ms = math.max(blocked_ms, redis.call('PTTL', KEYS[3]))
end
if blocked_ms > 0 then
  return {0, blocked_ms, 1}
end

local operations = tonumber(ARGV[5])
local slot = math.floor(now_ms / 900000)
if KEYS[3] and operations > 0 and ARGV[6] == '1' then
  local held_ms = redis.call('PTTL', KEYS[4])
  if held_ms > 0 then
    return {0, held_ms, 2}
  end
  local limit = tonumber(ARGV[7])
  if limit > 0 then
    local spent = operations
    local slots = redis.call('HGETALL', KEYS[5])
    for i = 1, #slots, 2 do
      if tonumber(slots[i]) > slot - 97 then
        spent = spent + tonumber(slots[i + 1])
      end
    end
    if spent > limit then
      return {0, tonumber(ARGV[8]), 2}
    end
  end
end

local state = redis.call('HMGET', bucket, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil or ts == nil then
  tokens = capacity
  ts = now_ms
end

tokens = math.min(capacity, tokens + math.max(0, now_ms - ts) * refill_per_ms)

local allowed = 0
local retry_ms = 0
if tokens >= cost + reserve then
  tokens = tokens - cost
  allowed = 1
else
  retry_ms = math.max(1, math.ceil((cost + reserve - tokens) / refill_per_ms))
end

redis.call('HSET', bucket, 'tokens', tostring(tokens), 'ts', tostring(now_ms))
redis.call('PEXPIRE', bucket, math.ceil(capacity / refill_per_ms) + 60000)
if allowed == 1 and KEYS[3] and operations > 0 then
  if redis.call('HINCRBY', KEYS[5], slot, operations) == operations then
    for _, old in ipairs(redis.call('HKEYS', KEYS[5])) do
      if tonumber(old) <= slot - 97 then
        redis.call('HDEL', KEYS[5], old)
      end
    end
  end
  redis.call('PEXPIRE', KEYS[5], 97 * 900000)
end
return {allowed, retry_ms, 0}
`;

// Accounts of one group are refused at about the same time, for different waits. The longest one stands.
const KEEP_LONGEST_SCRIPT = `
local wait_ms = tonumber(ARGV[1])
if redis.call('PTTL', KEYS[1]) < wait_ms then
  redis.call('SET', KEYS[1], '1', 'PX', wait_ms)
end
return 1
`;

const REFUSED_FOR = ["empty", "blocked", "reserved"] as const;

export class TokenBucketLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly config: RateLimitConfig,
    // Operations a day that each quota group of a platform may spend, where the limit is known.
    private readonly dailyOperations: Readonly<Record<string, number | undefined>> = {},
  ) {}

  async consume(platform: string, accountId: string, cost = 1, options: ConsumeOptions = {}): Promise<ConsumeResult> {
    const bucket = this.configFor(platform);
    if (cost > bucket.capacity) {
      throw new Error(`token cost ${String(cost)} exceeds the bucket capacity ${String(bucket.capacity)}`);
    }
    const ratio = options.reserveRatio ?? 0;
    if (ratio < 0 || ratio >= 1) {
      throw new Error(`token reserve ratio ${String(ratio)} must be at least 0 and below 1`);
    }
    const reserve = Math.min(bucket.capacity * ratio, bucket.capacity - cost);
    const keys = [bucketKey(platform, accountId), blockKey(platform, accountId)];
    const { quota } = options;
    if (quota !== undefined) {
      keys.push(
        groupBlockKey(platform, quota.group),
        backgroundHoldKey(platform, quota.group),
        spentKey(platform, quota.group),
      );
    }
    const reply = (await this.redis.eval(
      CONSUME_SCRIPT,
      keys.length,
      ...keys,
      bucket.capacity,
      bucket.refillPerSecond,
      cost,
      reserve,
      quota?.operations ?? 0,
      options.background === true ? 1 : 0,
      Math.floor((this.dailyOperations[platform] ?? 0) * BACKGROUND_QUOTA_SHARE),
      RESERVED_RETRY_MS,
    )) as [number, number, number];
    if (reply[0] === 1) {
      return { allowed: true };
    }
    return { allowed: false, retryAfterMs: reply[1], reason: REFUSED_FOR[reply[2]] ?? "empty" };
  }

  async block(platform: string, accountId: string, durationMs: number): Promise<void> {
    await this.redis.set(blockKey(platform, accountId), "1", "PX", Math.max(1, Math.ceil(durationMs)));
  }

  async blockGroup(platform: string, quotaGroup: string, durationMs: number): Promise<void> {
    await this.keepLongest(groupBlockKey(platform, quotaGroup), durationMs);
  }

  // Keeps only the background work of a group waiting, so what the platform gives back goes to today's numbers first.
  async holdBackground(platform: string, quotaGroup: string, durationMs: number): Promise<void> {
    await this.keepLongest(backgroundHoldKey(platform, quotaGroup), durationMs);
  }

  private async keepLongest(key: string, durationMs: number): Promise<void> {
    await this.redis.eval(KEEP_LONGEST_SCRIPT, 1, key, Math.max(1, Math.ceil(durationMs)));
  }

  private configFor(platform: string): BucketConfig {
    return this.config[platform] ?? this.config.default;
  }
}

function bucketKey(platform: string, accountId: string): string {
  return `ratelimit:bucket:${platform}:${accountId}`;
}

function blockKey(platform: string, accountId: string): string {
  return `ratelimit:block:${platform}:${accountId}`;
}

function groupBlockKey(platform: string, quotaGroup: string): string {
  return `ratelimit:block-group:${platform}:${quotaGroup}`;
}

function backgroundHoldKey(platform: string, quotaGroup: string): string {
  return `ratelimit:hold-background:${platform}:${quotaGroup}`;
}

function spentKey(platform: string, quotaGroup: string): string {
  return `ratelimit:spent:${platform}:${quotaGroup}`;
}

// UNVERIFIED(SPK-003): Meta and TikTok per-account request budgets are placeholders until measured at scale
// UNVERIFIED(SPK-001): Google Ads per-customer request budget is a placeholder until measured
// UNVERIFIED(SPK-002): Adjust Report Service request budget is a placeholder until measured
export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  default: { capacity: 5, refillPerSecond: 0.5 },
  meta: { capacity: 10, refillPerSecond: 1 },
  google: { capacity: 10, refillPerSecond: 1 },
  tiktok: { capacity: 5, refillPerSecond: 0.5 },
  adjust: { capacity: 5, refillPerSecond: 0.5 },
};
