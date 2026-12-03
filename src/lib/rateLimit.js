const DEFAULT_LIMITS = Object.freeze({
  login: Object.freeze({ maxRequests: 5, windowMs: 15 * 60 * 1000 }),
  checkin: Object.freeze({ maxRequests: 30, windowMs: 60 * 1000 })
});

export class RateLimiter {
  #limits;
  #clock;
  #windows = new Map();

  constructor({ limits = DEFAULT_LIMITS, clock = () => Date.now() } = {}) {
    if (typeof clock !== 'function') {
      throw new TypeError('Rate limiter clock must be a function.');
    }
    for (const scope of ['login', 'checkin']) {
      const limit = limits[scope];
      if (
        !limit ||
        !Number.isSafeInteger(limit.maxRequests) ||
        limit.maxRequests < 1 ||
        !Number.isSafeInteger(limit.windowMs) ||
        limit.windowMs < 1
      ) {
        throw new TypeError(`Rate limit for ${scope} must have positive integer settings.`);
      }
    }
    this.#limits = limits;
    this.#clock = clock;
  }

  consume(scope, ipAddress) {
    const policy = this.#limits[scope];
    if (!policy) {
      throw new TypeError(`Unsupported rate-limit scope: ${scope}`);
    }
    const ip = typeof ipAddress === 'string' && ipAddress.trim() !== ''
      ? ipAddress.trim()
      : 'unknown';
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new TypeError('Rate limiter clock must return non-negative milliseconds.');
    }

    for (const [key, window] of this.#windows) {
      if (now - window.startedAt >= window.windowMs) {
        this.#windows.delete(key);
      }
    }

    const key = `${scope}:${ip}`;
    let window = this.#windows.get(key);
    if (!window || now - window.startedAt >= policy.windowMs) {
      window = { startedAt: now, windowMs: policy.windowMs, count: 0 };
      this.#windows.set(key, window);
    }
    if (window.count >= policy.maxRequests) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((window.startedAt + policy.windowMs - now) / 1000)
        )
      };
    }
    window.count++;
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
