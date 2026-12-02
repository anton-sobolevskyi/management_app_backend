import { Global, Module, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import {
  InMemoryRateLimitStore,
  RATE_LIMIT_STORE,
} from './rate-limit.store';
import { RedisRateLimitStore } from './redis-rate-limit.store';

/**
 * Provides the shared rate-limit store.
 *
 * - When REDIS_URL is set → RedisRateLimitStore (multi-instance safe)
 * - Otherwise → InMemoryRateLimitStore (local / test default)
 *
 * The store is intentionally created in a useFactory so the decision is
 * made once at bootstrap and can later be replaced for BullMQ / shared
 * Redis clients without touching the guards.
 */
@Global()
@Module({
  providers: [
    {
      provide: RATE_LIMIT_STORE,
      useFactory: () => {
        const redisUrl = process.env.REDIS_URL?.trim();
        const logger = new Logger('RateLimitModule');

        if (redisUrl) {
          const redis = new Redis(redisUrl, {
            maxRetriesPerRequest: 2,
            enableReadyCheck: true,
            // Fail fast on connection errors instead of hanging requests
            connectTimeout: 5_000,
            lazyConnect: false,
          });

          redis.on('error', (err) => {
            logger.error(`Redis rate-limit client error: ${err.message}`);
          });

          logger.log('Using Redis-backed rate limit store');
          return new RedisRateLimitStore(redis);
        }

        logger.log('REDIS_URL not set – using in-memory rate limit store');
        return new InMemoryRateLimitStore();
      },
    },
  ],
  exports: [RATE_LIMIT_STORE],
})
export class RateLimitModule {}
