"use strict";

class RateLimiter {
  constructor(redisClient = null) {
    this.redis = redisClient;
    this.mem = new Map();
  }

  async hit(key, limit, windowMs) {
    if (this.redis && this.redis.isReady) {
      const ttlSec = Math.max(1, Math.ceil(windowMs / 1000));
      const count = await this.redis.incr(key);
      if (count === 1) {
        await this.redis.expire(key, ttlSec);
      }
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSec: count > limit ? ttlSec : 0,
      };
    }

    const now = Date.now();
    const cur = this.mem.get(key);
    if (!cur || now >= cur.resetAt) {
      this.mem.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: limit - 1, retryAfterSec: 0 };
    }
    cur.count += 1;
    const retryAfterSec = Math.max(1, Math.ceil((cur.resetAt - now) / 1000));
    return {
      allowed: cur.count <= limit,
      remaining: Math.max(0, limit - cur.count),
      retryAfterSec: cur.count > limit ? retryAfterSec : 0,
    };
  }
}

module.exports = { RateLimiter };
