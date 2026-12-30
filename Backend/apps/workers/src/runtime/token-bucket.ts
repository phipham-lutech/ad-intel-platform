import type { Redis } from "ioredis";

export interface BucketConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitConfig {
  default: BucketConfig;
  [platform: string]: BucketConfig;
}

export type ConsumeResult = { allowed: true } | { allowed: false; retryAfterMs: number; reason: "blocked" | "empty" };

export interface ConsumeOptions {
  reserveRatio?: number;
  // A quota several accounts spend from together. While it is blocked, none of them gets a token.
  quotaGroup?: string;
}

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
return {allowed, retry_ms, 0}
`;

// Accounts of one group are refused at about the same time, for different waits. The longest one stands.
const BLOCK_GROUP_SCRIPT = `
local wait_ms = tonumber(ARGV[1])
if redis.call('PTTL', KEYS[1]) < wait_ms then
  redis.call('SET', KEYS[1], '1', 'PX', wait_ms)
end
return 1
`;

export class TokenBucketLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly config: RateLimitConfig,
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
    if (options.quotaGroup !== undefined) {
      keys.push(groupBlockKey(platform, options.quotaGroup));
    }
    const reply = (await this.redis.eval(
      CONSUME_SCRIPT,
      keys.length,
      ...keys,
      bucket.capacity,
      bucket.refillPerSecond,
      cost,
      reserve,
    )) as [number, number, number];
    if (reply[0] === 1) {
      return { allowed: true };
    }
    return { allowed: false, retryAfterMs: reply[1], reason: reply[2] === 1 ? "blocked" : "empty" };
  }

  async block(platform: string, accountId: string, durationMs: number): Promise<void> {
    await this.redis.set(blockKey(platform, accountId), "1", "PX", Math.max(1, Math.ceil(durationMs)));
  }

  async blockGroup(platform: string, quotaGroup: string, durationMs: number): Promise<void> {
    const waitMs = Math.max(1, Math.ceil(durationMs));
    await this.redis.eval(BLOCK_GROUP_SCRIPT, 1, groupBlockKey(platform, quotaGroup), waitMs);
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
