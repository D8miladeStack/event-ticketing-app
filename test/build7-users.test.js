import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepository } from '../src/repositories/memory.js';
import { hashPassword } from '../src/lib/password.js';

async function createUser(repository, email, passwordHash) {
  return repository.createUser({
    email,
    passwordHash,
    role: 'attendee'
  });
}

test('Build 7 stores normalized users privately and returns safe profiles', async () => {
  const repository = new MemoryRepository();
  const passwordHash = await hashPassword('a secure passphrase');
  const profile = await createUser(repository, '  ALEX@Example.com ', passwordHash);

  assert.strictEqual(profile.email, 'alex@example.com');
  assert.strictEqual(profile.role, 'attendee');
  assert.ok(profile.id);
  assert.ok(profile.createdAt);
  assert.strictEqual(Object.hasOwn(profile, 'passwordHash'), false);
  assert.strictEqual(Object.hasOwn(profile, 'password'), false);
  assert.strictEqual(repository.store.users, undefined);
  assert.strictEqual(Object.hasOwn(repository, '#users'), false);

  const byId = await repository.getUserById(profile.id);
  assert.deepStrictEqual(byId, profile);
  assert.strictEqual(Object.hasOwn(byId, 'passwordHash'), false);

  const byEmail = await repository.getUserByEmail(' ALEX@example.COM ');
  assert.deepStrictEqual(byEmail, profile);
  assert.strictEqual(Object.hasOwn(byEmail, 'passwordHash'), false);

  const credentials = await repository.getUserCredentialsByEmail(' ALEX@example.COM ');
  assert.strictEqual(credentials.id, profile.id);
  assert.strictEqual(credentials.passwordHash, passwordHash);
  assert.strictEqual(credentials.password, undefined);
});

test('Build 7 rejects duplicate normalized emails and generates unique IDs', async () => {
  const repository = new MemoryRepository();
  const passwordHash = await hashPassword('a secure passphrase');
  const first = await createUser(repository, 'user@example.com', passwordHash);

  await assert.rejects(
    createUser(repository, ' USER@example.com ', passwordHash),
    (error) => error.code === 'EMAIL_TAKEN'
  );

  const second = await createUser(repository, 'another@example.com', passwordHash);
  assert.notStrictEqual(first.id, second.id);
});

test('Build 7 rolls back user records and the email index with failed transactions', async () => {
  const repository = new MemoryRepository();
  const passwordHash = await hashPassword('a secure passphrase');

  await assert.rejects(
    repository.withTransaction(async (_store, transaction) => {
      await transaction.createUser({
        email: 'rollback@example.com',
        passwordHash,
        role: 'organizer'
      });
      throw new Error('rollback user transaction');
    }),
    /rollback user transaction/
  );

  assert.strictEqual(
    await repository.getUserCredentialsByEmail('rollback@example.com'),
    null
  );

  const saved = await createUser(repository, 'rollback@example.com', passwordHash);
  assert.strictEqual(saved.email, 'rollback@example.com');
});

test('Build 7 refuses user records containing a plaintext password', async () => {
  const repository = new MemoryRepository();
  const passwordHash = await hashPassword('a secure passphrase');

  await assert.rejects(
    repository.createUser({
      email: 'unsafe@example.com',
      password: 'a secure passphrase',
      passwordHash,
      role: 'attendee'
    }),
    (error) => error.code === 'VALIDATION'
  );
  assert.strictEqual(
    await repository.getUserCredentialsByEmail('unsafe@example.com'),
    null
  );
});
