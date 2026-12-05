import { createHash } from 'node:crypto';

const DEFAULT_LIMITS = Object.freeze({
  // Login limits apply to failed credential checks only. A successful login
  // releases its provisional reservation and does not consume the allowance.
  login: Object.freeze({
    maxRequests: 5,
    maxFailuresPerIp: 30,
    windowMs: 15 * 60 * 1000
  }),
  checkin: Object.freeze({ maxRequests: 30, windowMs: 60 * 1000 })
});

function normalizeIp(ipAddress) {
  return typeof ipAddress === 'string' && ipAddress.trim() !== ''
    ? ipAddress.trim()
    : 'unknown';
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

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
        limit.windowMs < 1 ||
        (scope === 'login' && limit.maxFailuresPerIp !== undefined &&
          (!Number.isSafeInteger(limit.maxFailuresPerIp) || limit.maxFailuresPerIp < 1))
      ) {
        throw new TypeError(`Rate limit for ${scope} must have positive integer settings.`);
      }
    }
    this.#limits = limits;
    this.#clock = clock;
  }

  #now() {
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new TypeError('Rate limiter clock must return non-negative milliseconds.');
    }
    return now;
  }

  #prune(now) {
    for (const [key, window] of this.#windows) {
      if (now - window.startedAt >= window.windowMs) {
        this.#windows.delete(key);
      }
    }
  }

  #getActiveWindow(key, windowMs, now) {
    let window = this.#windows.get(key);
    if (!window || now - window.startedAt >= windowMs) {
      window = { startedAt: now, windowMs, count: 0 };
      this.#windows.set(key, window);
    }
    return window;
  }

  #retryAfter(window, now) {
    return Math.max(1, Math.ceil((window.startedAt + window.windowMs - now) / 1000));
  }

  #getLoginWindow(key, windowMs, now) {
    let window = this.#windows.get(key);
    if (!window || now - window.startedAt >= windowMs) {
      window = { startedAt: now, windowMs, failedCount: 0, pendingCount: 0 };
      this.#windows.set(key, window);
    }
    return window;
  }

  /**
   * Reserve a login attempt before verifying credentials. Call succeed() for
   * valid credentials, fail() for invalid credentials, and release() for
   * validation or unexpected errors. This reservation pattern also makes
   * concurrent login requests count safely while password checks are running.
   */
  beginLoginAttempt(ipAddress, email) {
    const policy = this.#limits.login;
    const ip = normalizeIp(ipAddress);
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const accountKey = `login:account-ip:${digest(`${ip}\n${normalizedEmail}`)}`;
    const ipKey = `login:ip:${digest(ip)}`;
    const ipLimit = policy.maxFailuresPerIp ?? Math.max(30, policy.maxRequests * 6);
    const now = this.#now();
    this.#prune(now);

    const accountWindow = this.#windows.get(accountKey);
    const ipWindow = this.#windows.get(ipKey);
    const accountAttempts = (accountWindow?.failedCount ?? 0) + (accountWindow?.pendingCount ?? 0);
    const ipAttempts = (ipWindow?.failedCount ?? 0) + (ipWindow?.pendingCount ?? 0);
    const blockedWindows = [];
    if (accountAttempts >= policy.maxRequests && accountWindow) blockedWindows.push(accountWindow);
    if (ipAttempts >= ipLimit && ipWindow) blockedWindows.push(ipWindow);

    if (blockedWindows.length > 0) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(...blockedWindows.map((window) => this.#retryAfter(window, now))),
        succeed() {},
        fail() {},
        release() {}
      };
    }

    const accountCounter = this.#getLoginWindow(accountKey, policy.windowMs, now);
    const ipCounter = this.#getLoginWindow(ipKey, policy.windowMs, now);
    accountCounter.pendingCount += 1;
    ipCounter.pendingCount += 1;

    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      accountCounter.pendingCount = Math.max(0, accountCounter.pendingCount - 1);
      ipCounter.pendingCount = Math.max(0, ipCounter.pendingCount - 1);
      if (outcome === 'failure') {
        accountCounter.failedCount += 1;
        ipCounter.failedCount += 1;
      } else if (outcome === 'success') {
        // A successful authentication resets failures for this account/IP
        // pair. The aggregate IP counter remains to protect other accounts.
        accountCounter.failedCount = 0;
      }
      if (
        accountCounter.failedCount + accountCounter.pendingCount === 0 &&
        this.#windows.get(accountKey) === accountCounter
      ) this.#windows.delete(accountKey);
      if (
        ipCounter.failedCount + ipCounter.pendingCount === 0 &&
        this.#windows.get(ipKey) === ipCounter
      ) this.#windows.delete(ipKey);
    };

    return {
      allowed: true,
      retryAfterSeconds: 0,
      succeed: () => finish('success'),
      fail: () => finish('failure'),
      release: () => finish('release')
    };
  }

  // Retained for existing callers and check-in throttling. The login route no
  // longer calls consume('login'); it uses beginLoginAttempt() instead.
  consume(scope, ipAddress) {
    const policy = this.#limits[scope];
    if (!policy) {
      throw new TypeError(`Unsupported rate-limit scope: ${scope}`);
    }
    const ip = normalizeIp(ipAddress);
    const now = this.#now();
    this.#prune(now);

    const key = `${scope}:${ip}`;
    const window = this.#getActiveWindow(key, policy.windowMs, now);
    if (window.count >= policy.maxRequests) {
      return { allowed: false, retryAfterSeconds: this.#retryAfter(window, now) };
    }
    window.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
