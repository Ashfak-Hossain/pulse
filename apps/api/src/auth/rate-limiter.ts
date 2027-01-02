import { Logger, type OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { Redis } from 'ioredis';
import { RateLimitedException } from '../common/rate-limited.exception.js';

const REDIS_TIMEOUT_MS = 1000;

// Only a count above zero goes down. If the window ended since the hit, a plain DECR would leave a
// negative count behind, with no expiry
const GIVE_BACK = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then
  redis.call('DECR', KEYS[1])
end`;

/** One fixed-window limit: at most `max` hits per subject in each `windowSec`. */
export type RateLimit = {
  readonly name: string;
  readonly max: number;
  readonly windowSec: number;
};

/** One limit and whom it counts: a hash or a random id, so Redis never holds an email or an IP. */
export type Hit = [limit: RateLimit, subject: string];

/**
 * Counts hits per subject in Redis. Fails closed: when Redis cannot answer, the caller gets 503,
 * because without counts a guesser would have unlimited tries.
 */
export class RateLimiter implements OnApplicationShutdown {
  private readonly logger = new Logger(RateLimiter.name);
  private readonly redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: REDIS_TIMEOUT_MS,
      commandTimeout: REDIS_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
    });

    this.redis.on('error', (error: Error) => this.logger.warn(`Redis: ${error.message}`));
  }

  /**
   * Counts one hit. Over the limit → 429 with the seconds left in the window. Counting and
   * deciding are one atomic INCR, so parallel requests cannot all slip in under the limit.
   */
  async hit(limit: RateLimit, subject: string): Promise<void> {
    const key = `rl:${limit.name}:${subject}`;
    let count: unknown;
    let ttl: unknown;

    try {
      // One round trip: count, start the window on the first hit only (NX), read the time left
      const replies = await this.redis
        .multi()
        .incr(key)
        .expire(key, limit.windowSec, 'NX')
        .ttl(key)
        .exec();
      [count, , ttl] = unwrap(replies);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Rate limit unavailable: ${reason}`);
      throw new ServiceUnavailableException('Sign-in is unavailable; try again shortly');
    }

    if (typeof count !== 'number' || count < 1) {
      this.logger.error(`Rate limit unavailable: unexpected INCR reply ${String(count)}`);
      throw new ServiceUnavailableException('Sign-in is unavailable; try again shortly');
    }
    if (count > limit.max) {
      throw new RateLimitedException(typeof ttl === 'number' && ttl > 0 ? ttl : limit.windowSec);
    }
  }

  /**
   * Counts a request under each limit, in order, and returns the hits it spent. A known browser
   * (caller.ts) has a limit of its own and one that all known browsers of the address share. When
   * the shared one is full it counts as a stranger: someone with copied cookies can fill it, and
   * the owner's browser must not be worse off than one without a cookie.
   */
  async hitAll(stranger: Hit[], known?: { own: Hit; shared: Hit }): Promise<Hit[]> {
    if (known) {
      await this.hit(...known.own);
      try {
        await this.hit(...known.shared);
        return [known.own, known.shared];
      } catch (error) {
        if (!(error instanceof RateLimitedException)) throw error;
      }
    }
    for (const hit of stranger) await this.hit(...hit);
    return known ? [known.own, ...stranger] : stranger;
  }

  /** Takes back one hit that should not count, such as a failed send or a right password. Never throws. */
  async giveBack(limit: RateLimit, subject: string): Promise<void> {
    try {
      await this.redis.eval(GIVE_BACK, 1, `rl:${limit.name}:${subject}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Rate limit hit not given back: ${reason}`);
    }
  }

  onApplicationShutdown(): void {
    // Counts live in Redis, nothing to flush.
    this.redis.disconnect();
  }
}

/** MULTI answers one [error, reply] pair per command, or null when the transaction was dropped. */
function unwrap(replies: [Error | null, unknown][] | null): unknown[] {
  if (!replies) {
    throw new Error('Redis dropped the transaction');
  }

  return replies.map(([error, reply]) => {
    if (error) {
      throw error;
    }
    return reply;
  });
}
