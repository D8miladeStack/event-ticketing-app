import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/lib/password.js';

test('Build 7 hashes passwords with independent salts and verifies them', async () => {
  const password = 'correct horse battery staple';
  const firstHash = await hashPassword(password);
  const secondHash = await hashPassword(password);

  assert.notStrictEqual(firstHash, secondHash);
  assert.match(firstHash, /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.strictEqual(firstHash.includes(password), false);
  assert.strictEqual(await verifyPassword(password, firstHash), true);
  assert.strictEqual(await verifyPassword('incorrect password', firstHash), false);
  assert.strictEqual(await verifyPassword(password, 'not-a-scrypt-hash'), false);
  assert.strictEqual(
    await verifyPassword(
      password,
      `scrypt$16384$8$1$${'g'.repeat(32)}$${'a'.repeat(128)}`
    ),
    false
  );
});

test('Build 7 rejects passwords shorter than eight characters when hashing', async () => {
  await assert.rejects(
    hashPassword('short'),
    (error) => error.code === 'VALIDATION'
  );
  assert.strictEqual(await verifyPassword('short', 'not-a-scrypt-hash'), false);
  await assert.rejects(
    hashPassword(null),
    (error) => error.code === 'VALIDATION'
  );
});
