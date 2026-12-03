import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DomainError } from '../src/domain/errors.js';
import { TokenService } from '../src/lib/token.js';

const SECRET = 'build-7-test-signing-secret-with-enough-bytes';

function signedToken(header, payload, secret = SECRET) {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const content = `${encodedHeader}.${encodedPayload}`;
  const signature = createHmac('sha256', secret).update(content).digest('base64url');
  return `${content}.${signature}`;
}

function expectUnauthenticated(operation) {
  assert.throws(operation, (error) =>
    error instanceof DomainError && error.code === 'UNAUTHENTICATED'
  );
}

test('Build 7 signs and verifies HS256 tokens with identity and expiration claims', () => {
  const tokenService = new TokenService({
    secret: SECRET,
    expiresInSeconds: 120,
    clock: () => 1_800_000_000
  });
  const token = tokenService.sign({ id: 'user-123', role: 'attendee' });
  const [encodedHeader] = token.split('.');
  const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString());
  const claims = tokenService.verify(token);

  assert.deepStrictEqual(header, { alg: 'HS256', typ: 'JWT' });
  assert.deepStrictEqual(claims, {
    userId: 'user-123',
    role: 'attendee',
    issuedAt: 1_800_000_000,
    expiresAt: 1_800_000_120,
    tokenId: claims.tokenId
  });
  assert.match(claims.tokenId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('Build 7 rejects tampered, expired, malformed, and unsupported-algorithm tokens', () => {
  let now = 1_800_000_000;
  const tokenService = new TokenService({
    secret: SECRET,
    expiresInSeconds: 1,
    clock: () => now
  });
  const token = tokenService.sign({ id: 'user-123', role: 'organizer' });
  const [header, payload, signature] = token.split('.');

  expectUnauthenticated(() => tokenService.verify(`${header}.${payload}.${'A'.repeat(signature.length)}`));
  now += 1;
  expectUnauthenticated(() => tokenService.verify(token));
  expectUnauthenticated(() => tokenService.verify('not.a.token.at.all'));
  expectUnauthenticated(() => tokenService.verify('%%%'));

  const invalidAlgorithm = signedToken(
    { alg: 'none', typ: 'JWT' },
    { sub: 'user-123', role: 'attendee', iat: now, exp: now + 60 }
  );
  expectUnauthenticated(() => tokenService.verify(invalidAlgorithm));
});

test('Build 7 rejects invalid token claims and signing secrets', async (t) => {
  const tokenService = new TokenService({
    secret: SECRET,
    clock: () => 1_800_000_000
  });

  await t.test('Build 7 revokes a token until its expiry', async () => {
    const tokenService = new TokenService({
      secret: SECRET,
      clock: () => 1_800_000_000
    });
    const token = tokenService.sign({ id: 'user-123', role: 'attendee' });

    assert.strictEqual(tokenService.verify(token).userId, 'user-123');
    await tokenService.revoke(token);
    expectUnauthenticated(() => tokenService.verify(token));
  });
  for (const payload of [
    { sub: '', role: 'attendee', iat: 1_800_000_000, exp: 1_800_003_600 },
    { sub: 'user', role: 'superuser', iat: 1_800_000_000, exp: 1_800_003_600 },
    { sub: 'user', role: 'attendee', iat: 1_800_000_000, exp: 1_800_000_000 },
    { sub: 'user', role: 'attendee', iat: 'now', exp: 1_800_003_600 }
  ]) {
    const token = signedToken({ alg: 'HS256', typ: 'JWT' }, {
      ...payload,
      jti: 'd80a0a9e-cfaa-4dcf-a544-93ceaf943f03'
    });
    expectUnauthenticated(() => tokenService.verify(token));
  }

  assert.throws(() => new TokenService(), /JWT_SECRET/);
  assert.throws(() => new TokenService({ secret: 'too-short' }), /JWT_SECRET/);
  assert.throws(
    () => new TokenService({ secret: SECRET, expiresInSeconds: 0 }),
    /Token lifetime/
  );
});
