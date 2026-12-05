import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../src/lib/rateLimit.js';

test('successful login resets failed-password count for the same account and IP', () => {
  let now = 1_000;
  const limiter = new RateLimiter({
    clock: () => now,
    limits: {
      login: { maxRequests: 2, maxFailuresPerIp: 10, windowMs: 60_000 },
      checkin: { maxRequests: 30, windowMs: 60_000 }
    }
  });

  limiter.beginLoginAttempt('127.0.0.1', 'person@example.test').fail();
  const validAttempt = limiter.beginLoginAttempt('127.0.0.1', 'person@example.test');
  assert.equal(validAttempt.allowed, true);
  validAttempt.succeed();

  limiter.beginLoginAttempt('127.0.0.1', 'person@example.test').fail();
  limiter.beginLoginAttempt('127.0.0.1', 'person@example.test').fail();
  const blocked = limiter.beginLoginAttempt('127.0.0.1', 'person@example.test');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 60);
});

test('an account failure bucket does not block a different account sharing the same IP', () => {
  const limiter = new RateLimiter({
    clock: () => 1_000,
    limits: {
      login: { maxRequests: 1, maxFailuresPerIp: 10, windowMs: 60_000 },
      checkin: { maxRequests: 30, windowMs: 60_000 }
    }
  });

  limiter.beginLoginAttempt('127.0.0.1', 'first@example.test').fail();
  assert.equal(limiter.beginLoginAttempt('127.0.0.1', 'first@example.test').allowed, false);
  const secondAccount = limiter.beginLoginAttempt('127.0.0.1', 'second@example.test');
  assert.equal(secondAccount.allowed, true);
  secondAccount.release();
});


test('pending login reservations block concurrent attempts and release without recording a failure', () => {
  const limiter = new RateLimiter({
    clock: () => 1_000,
    limits: {
      login: { maxRequests: 1, maxFailuresPerIp: 5, windowMs: 60_000 },
      checkin: { maxRequests: 30, windowMs: 60_000 }
    }
  });

  const pending = limiter.beginLoginAttempt('127.0.0.1', 'pending@example.test');
  assert.equal(pending.allowed, true);
  assert.equal(
    limiter.beginLoginAttempt('127.0.0.1', 'pending@example.test').allowed,
    false
  );

  pending.release();
  const retry = limiter.beginLoginAttempt('127.0.0.1', 'pending@example.test');
  assert.equal(retry.allowed, true);
  retry.release();
});

test('an expired in-flight login reservation cannot overwrite the next rate-limit window', () => {
  let now = 1_000;
  const limiter = new RateLimiter({
    clock: () => now,
    limits: {
      login: { maxRequests: 1, maxFailuresPerIp: 5, windowMs: 1_000 },
      checkin: { maxRequests: 30, windowMs: 60_000 }
    }
  });

  const oldAttempt = limiter.beginLoginAttempt('127.0.0.1', 'window@example.test');
  now += 1_000;
  const newAttempt = limiter.beginLoginAttempt('127.0.0.1', 'window@example.test');
  assert.equal(newAttempt.allowed, true);

  oldAttempt.fail();
  assert.equal(
    limiter.beginLoginAttempt('127.0.0.1', 'window@example.test').allowed,
    false
  );
  newAttempt.release();
});
