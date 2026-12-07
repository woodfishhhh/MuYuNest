interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitRule {
  windowMs: number;
  max: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const PRUNE_CHECK_INTERVAL = 256;
const PRUNE_COOLDOWN_MS = 1000;

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxEntries: number;
  private checksSincePrune = 0;
  private lastPruneAt = 0;

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries =
      Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.trunc(maxEntries) : DEFAULT_MAX_ENTRIES;
  }

  public get size() {
    return this.buckets.size;
  }

  public pruneExpired(now = Date.now()) {
    this.lastPruneAt = now;
    this.checksSincePrune = 0;
    for (const [bucketKey, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(bucketKey);
      }
    }
  }

  public check(key: string, rule: RateLimitRule) {
    const now = Date.now();
    this.checksSincePrune += 1;
    if (this.checksSincePrune >= PRUNE_CHECK_INTERVAL) {
      this.pruneExpired(now);
    }

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      if (!existing && this.buckets.size >= this.maxEntries) {
        if (now - this.lastPruneAt >= PRUNE_COOLDOWN_MS) {
          this.pruneExpired(now);
        }
        if (this.buckets.size >= this.maxEntries) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) {
            this.buckets.delete(oldestKey);
          }
        }
      }

      this.buckets.set(key, {
        count: 1,
        resetAt: now + rule.windowMs,
      });
      return {
        allowed: true as const,
        remaining: Math.max(rule.max - 1, 0),
        resetAt: now + rule.windowMs,
      };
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
    return {
      allowed: true as const,
      remaining: Math.max(rule.max - existing.count, 0),
      resetAt: existing.resetAt,
    };
  }
}
