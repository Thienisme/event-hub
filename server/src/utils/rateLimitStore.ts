import { MemoryStore, type Options, type Store } from 'express-rate-limit';
import { cacheClient } from '../config/redis';

// Tăng bộ đếm và đặt hạn nguyên khối để khoá luôn hết hạn dù Node dừng đột ngột.
const INCREMENT = `
  local hits = redis.call('INCR', KEYS[1])
  local ttl = redis.call('PTTL', KEYS[1])
  if hits == 1 or ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = redis.call('PTTL', KEYS[1])
  end
  return {hits, ttl}
`;

// Request thành công có thể kết thúc sau khi khoá hết hạn.
const DECREMENT = `
  local hits = tonumber(redis.call('GET', KEYS[1]))
  if hits and hits > 0 then
    redis.call('DECR', KEYS[1])
  end
`;

let lastErrorLogAt = 0;

function logRedisError(error: unknown) {
  const now = Date.now();
  if (now - lastErrorLogAt < 10_000) return;
  lastErrorLogAt = now;
  console.error('[rate-limit] Lệnh Redis lỗi, dùng hạn mức trong RAM:', error instanceof Error ? error.message : error);
}

export class RedisRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private readonly fallback = new MemoryStore();
  private windowMs = 0;

  constructor(name: string) {
    this.prefix = `${process.env.RATE_LIMIT_PREFIX ?? 'rl:'}${name}:`;
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
    this.fallback.init(options);
  }

  async increment(key: string) {
    try {
      // cacheClient giới hạn thời gian chờ để lỗi Redis không giữ request.
      const [totalHits, ttl] = await cacheClient.eval(
        INCREMENT, 1, this.prefix + key, this.windowMs
      ) as [number, number];
      return { totalHits, resetTime: new Date(Date.now() + ttl) };
    } catch (error) {
      logRedisError(error);
      // Duy trì hạn mức theo tiến trình trong lúc Redis gặp lỗi.
      return this.fallback.increment(key);
    }
  }

  async decrement(key: string) {
    try {
      await cacheClient.eval(DECREMENT, 1, this.prefix + key);
    } catch (error) {
      logRedisError(error);
      await this.fallback.decrement(key);
    }
  }

  async resetKey(key: string) {
    await this.fallback.resetKey(key);
    try {
      await cacheClient.del(this.prefix + key);
    } catch (error) {
      logRedisError(error);
    }
  }
}
