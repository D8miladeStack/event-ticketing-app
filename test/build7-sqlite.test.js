import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashPassword } from '../src/lib/password.js';
import { TokenService } from '../src/lib/token.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { AuthService } from '../src/services/authService.js';

const SECRET = 'build-7-test-signing-secret-with-enough-bytes';
const PASSWORD = 'a strong test password';

function createDatabaseScope(t) {
  const directory = mkdtempSync(join(tmpdir(), 'event-ticketing-auth-'));
  const databasePath = join(directory, 'auth.sqlite');
  const repositories = new Set();
  t.after(() => {
    for (const repository of repositories) {
      repository.close();
    }
    rmSync(directory, { recursive: true, force: true });
  });

  return {
    openRepository() {
      const repository = new MemoryRepository({ authDatabasePath: databasePath });
      repositories.add(repository);
      return repository;
    },
    closeRepository(repository) {
      repository.close();
      repositories.delete(repository);
    }
  };
}

function createAuthService(repository) {
  return new AuthService({
    repository,
    tokenService: new TokenService({ secret: SECRET, revocationStore: repository })
  });
}

test('Build 7 SQLite persists users and normalized unique emails between repository instances', async (t) => {
  const database = createDatabaseScope(t);
  const firstRepository = database.openRepository();
  const passwordHash = await hashPassword(PASSWORD);
  const user = await firstRepository.createUser({
    email: 'Persistent@example.test',
    passwordHash,
    role: 'attendee'
  });
  database.closeRepository(firstRepository);

  const secondRepository = database.openRepository();
  assert.strictEqual((await secondRepository.getUserById(user.id)).email, 'persistent@example.test');
  assert.strictEqual((await secondRepository.getUserByEmail(' PERSISTENT@example.test ')).id, user.id);
  await assert.rejects(
    secondRepository.createUser({
      email: 'persistent@example.test',
      passwordHash,
      role: 'attendee'
    }),
    (error) => error.code === 'EMAIL_TAKEN'
  );
});

test('Build 7 SQLite rolls back user creation while invitations remain process-local', async (t) => {
  const database = createDatabaseScope(t);
  const firstRepository = database.openRepository();
  const passwordHash = await hashPassword(PASSWORD);

  await assert.rejects(
    firstRepository.withTransaction(async (_store, transaction) => {
      assert.strictEqual(transaction.consumeInvite('staff'), true);
      transaction.createUser({
        email: 'rolled-back@example.test',
        passwordHash,
        role: 'staff'
      });
      throw new Error('rollback persistent auth transaction');
    }),
    /rollback persistent auth transaction/
  );
  database.closeRepository(firstRepository);

  const secondRepository = database.openRepository();
  assert.strictEqual(await secondRepository.getUserByEmail('rolled-back@example.test'), null);
  await secondRepository.withTransaction(async (_store, transaction) => {
    assert.strictEqual(transaction.consumeInvite('staff'), true);
    transaction.createUser({
      email: 'committed@example.test',
      passwordHash,
      role: 'staff'
    });
  });
});

test('Build 7 SQLite shares token revocation across repository instances', async (t) => {
  const database = createDatabaseScope(t);
  const firstRepository = database.openRepository();
  const firstAuth = createAuthService(firstRepository);
  const passwordHash = await hashPassword(PASSWORD);
  const user = await firstRepository.createUser({
    email: 'revocation@example.test',
    passwordHash,
    role: 'attendee'
  });
  const token = firstAuth.tokenService.sign(user);
  await firstAuth.tokenService.revoke(token);
  database.closeRepository(firstRepository);

  const secondRepository = database.openRepository();
  const secondAuth = createAuthService(secondRepository);
  assert.throws(
    () => secondAuth.tokenService.verify(token),
    (error) => error.code === 'UNAUTHENTICATED'
  );
});

test('Build 7 SQLite serializes duplicate registrations across repository instances', async (t) => {
  const database = createDatabaseScope(t);
  const firstRepository = database.openRepository();
  const secondRepository = database.openRepository();
  const passwordHash = await hashPassword(PASSWORD);
  const registration = (repository, email) => repository.createUser({
    email,
    passwordHash,
    role: 'attendee'
  });

  const results = await Promise.allSettled([
    registration(firstRepository, 'duplicate@example.test'),
    registration(secondRepository, 'DUPLICATE@example.test')
  ]);
  assert.strictEqual(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.strictEqual(results.filter((result) => result.status === 'rejected').length, 1);
  assert.strictEqual(
    (await firstRepository.getUserByEmail('duplicate@example.test')) !== null,
    true
  );
});
