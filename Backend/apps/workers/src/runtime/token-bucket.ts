import type { Redis } from "ioredis";

export interface BucketConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitConfig {
  default: BucketConfig;
  [platform: string]: BucketConfig;
}

export type ConsumeResult = { allowed: true } | { allowed: false; retryAfterMs: number };

const CONSUME_SCRIPT = `
local bucket = KEYS[1]
local block = KEYS[2]
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2]) / 1000
local cost = tonumber(ARGV[3])

local now = redis.call('TIME')
local now_ms = now[1] * 1000 + math.floor(now[2] / 1000)

local blocked_ms = redis.call('PTTL', block)
if blocked_ms > 0 then
  return {0, blocked_ms}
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
if tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry_ms = math.ceil((cost - tokens) / refill_per_ms)
end

redis.call('HSET', bucket, 'tokens', tostring(tokens), 'ts', tostring(now_ms))
redis.call('PEXPIRE', bucket, math.ceil(capacity / refill_per_ms) + 60000)
return {allowed, retry_ms}
`;

export class TokenBucketLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly config: RateLimitConfig,
  ) {}

  async consume(platform: string, accountId: string, cost = 1): Promise<ConsumeResult> {
    const bucket = this.configFor(platform);
    if (cost > bucket.capacity) {
      throw new Error(`token cost ${String(cost)} exceeds the bucket capacity ${String(bucket.capacity)}`);
    }
    const reply = (await this.redis.eval(
      CONSUME_SCRIPT,
      2,
      bucketKey(platform, accountId),
      blockKey(platform, accountId),
      bucket.capacity,
      bucket.refillPerSecond,
      cost,
    )) as [number, number];
    return reply[0] === 1 ? { allowed: true } : { allowed: false, retryAfterMs: reply[1] };
  }

  async block(platform: string, accountId: string, durationMs: number): Promise<void> {
    await this.redis.set(blockKey(platform, accountId), "1", "PX", Math.max(1, Math.ceil(durationMs)));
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
