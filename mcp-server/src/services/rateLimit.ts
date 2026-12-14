export class SlidingWindowRateLimiter {
  private readonly timestampsByUser = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequestsPerWindow = 30, windowMs = 60_000) {
    this.maxRequests = Math.max(1, maxRequestsPerWindow);
    this.windowMs = Math.max(1_000, windowMs);
  }

  public checkAndConsume(
    userId: string,
    nowMs = Date.now(),
  ): { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = this.timestampsByUser.get(userId) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const retryAfterMs = Math.max(1_000, oldest + this.windowMs - nowMs);
      this.timestampsByUser.set(userId, active);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
      };
    }

    active.push(nowMs);
    this.timestampsByUser.set(userId, active);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
    };
  }
}
