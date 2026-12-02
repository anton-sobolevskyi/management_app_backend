import Redis from 'ioredis';
import { RateLimitHit, RateLimitStore } from './rate-limit.store';

/**
 * Multi-instance rate limit store backed by Redis.
 *
 * Uses a simple fixed-window counter:
 *   INCR key
 *   PEXPIRE key windowMs NX   (only set TTL when the key is new)
 *   PTTL key
 *
 * The original RateLimitStore interface is preserved so existing guards
 * require no changes.
 */
export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  async hit(
    key: string,
    windowMs: number,
    now = Date.now(),
  ): Promise<RateLimitHit> {
    const redisKey = `rl:${key}`;

    const pipeline = this.redis.pipeline();
    pipeline.incr(redisKey);
    // Only set the TTL when the key is first created (NX).
    pipeline.pexpire(redisKey, windowMs, 'NX');
    pipeline.pttl(redisKey);

    const results = await pipeline.exec();

    if (!results) {
      throw new Error('Redis rate-limit pipeline returned no results');
    }

    const incrErr = results[0][0];
    if (incrErr) {
      throw incrErr;
    }

    const count = results[0][1] as number;
    let pttl = results[2][1] as number;

    // -1 = key exists but has no expiry, -2 = key does not exist
    if (pttl < 0) {
      pttl = windowMs;
      await this.redis.pexpire(redisKey, windowMs);
    }

    return {
      count,
      resetAt: now + pttl,
    };
  }
}
