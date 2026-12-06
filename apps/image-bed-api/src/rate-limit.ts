interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitRule {
  windowMs: number;
  max: number;
}

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private checksSincePrune = 0;

  public get size() {
    return this.buckets.size;
  }

  public pruneExpired(now = Date.now()) {
    for (const [bucketKey, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(bucketKey);
      }
    }
  }

  public check(key: string, rule: RateLimitRule) {
    const now = Date.now();
    this.checksSincePrune += 1;
    if (this.checksSincePrune >= 256 || this.buckets.size > 1024) {
      this.checksSincePrune = 0;
      this.pruneExpired(now);
    }

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, {
        count: 1,
        resetAt: now + rule.windowMs,
      });
      return { allowed: true as const, remaining: Math.max(rule.max - 1, 0), resetAt: now + rule.windowMs };
    }

    if (existing.count >= rule.max) {
      return {
        allowed: false as const,
        remaining: 0,
        resetAt: existing.resetAt,
      };
    }

    existing.count += 1;
    this.buckets.set(key, existing);
    return { allowed: true as const, remaining: Math.max(rule.max - existing.count, 0), resetAt: existing.resetAt };
  }
}
