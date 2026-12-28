import {Redis} from 'ioredis';

import {redisConnection} from './connection.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export class RateLimiter {
  private readonly redis: Redis;

  constructor(
    redisUrl: string,
    private readonly prefix = 'klip',
  ) {
    const options = {...(redisConnection(redisUrl) as Record<string, unknown>)};
    delete options.maxRetriesPerRequest;
    this.redis = new Redis(options);
    this.redis.on('error', () => undefined);
  }

  async hit(key: string, limit: number, windowSec: number): Promise<RateLimitResult> {
    const window = Math.floor(Date.now() / 1000 / windowSec);
    const redisKey = `${this.prefix}:ratelimit:${key}:${window}`;
    const res = await this.redis.multi().incr(redisKey).expire(redisKey, windowSec).exec();
    const used = Number(res?.[0]?.[1] ?? 0);
    const retryAfterSec = (window + 1) * windowSec - Math.floor(Date.now() / 1000);
    return {allowed: used <= limit, remaining: Math.max(0, limit - used), retryAfterSec};
  }

  async close(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
