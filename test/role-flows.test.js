import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AuthService } from '../src/services/authService.js';
import { EventService } from '../src/services/eventService.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { TokenService } from '../src/lib/token.js';
import { seedDemoEvents } from '../src/seed/demoEvents.js';
import { searchEvents } from '../src/domain/eventSearch.js';

const PASSWORD = 'Gather-test-password-27!';

function createAuthService() {
  const repository = new MemoryRepository();
  const tokenService = new TokenService({ secret: 'gather-test-secret-that-is-long-enough-123' });
  return { repository, authService: new AuthService({ repository, tokenService }) };
}

test('login verifies the role selected by the user', async () => {
  const { authService } = createAuthService();
  await authService.signup({
    email: 'attendee-role@example.test',
    password: PASSWORD,
    role: 'attendee'
  });

  await assert.rejects(
    authService.login({
      email: 'attendee-role@example.test',
      password: PASSWORD,
      role: 'organizer'
    }),
    (error) => error.code === 'INVALID_CREDENTIALS'
  );

  const result = await authService.login({
    email: 'attendee-role@example.test',
    password: PASSWORD,
    role: 'attendee'
  });
  assert.equal(result.user.role, 'attendee');
});

test('demo seeder creates 25 published Nigerian demo events with descriptions and ticket tiers', async () => {
  const repository = new MemoryRepository();
  const eventService = new EventService({ repository });

  const result = await seedDemoEvents(eventService, repository);
  assert.deepEqual(result, { seeded: true, count: 25 });

  const events = await eventService.searchPublishedEvents(new URLSearchParams());
  assert.equal(events.length, 25);
  assert.ok(new Set(events.map((event) => event.city)).size >= 8);
  assert.ok(new Set(events.map((event) => event.category)).size >= 8);
  assert.ok(events.every((event) => event.status === 'published'));
  assert.ok(events.every((event) => event.description.length > 30));
  assert.ok(events.every((event) => event.tiers.length >= 2));
  assert.ok(events.every((event) => event.seatsLeft > 0));

  const repeat = await seedDemoEvents(eventService, repository);
  assert.deepEqual(repeat, { seeded: false, count: 25 });
});

test('event search can match category and description text', async () => {
  const sample = [{
    id: 'event-1',
    title: 'Lagos gathering',
    category: 'Technology',
    description: 'A practical product design workshop',
    city: 'Lagos',
    venue: 'Civic Centre',
    date: '2027-01-01T10:00:00.000Z',
    status: 'published',
    tiers: [],
    cheapestPriceCents: null,
    availableSeats: 10
  }];

  assert.equal(searchEvents(sample, { q: 'technology' }).length, 1);
  assert.equal(searchEvents(sample, { q: 'product design' }).length, 1);
});

test('login and signup pages expose all three account roles without embedding invitation secrets', async () => {
  const login = await readFile(new URL('../public/login.html', import.meta.url), 'utf8');
  const signup = await readFile(new URL('../public/signup.html', import.meta.url), 'utf8');
  const signupScript = await readFile(new URL('../public/js/pages/signup.js', import.meta.url), 'utf8');

  for (const role of ['attendee', 'organizer', 'staff']) {
    assert.match(login, new RegExp(`value="${role}"`));
    assert.match(signup, new RegExp(`value="${role}"`));
  }
  assert.match(signup, /organizerInviteCode/);
  assert.match(signup, /staffInviteCode/);
  assert.match(signup, /Copy ID/);
  assert.match(signup, /Save ID/);
  assert.match(signupScript, /copyText/);
  assert.doesNotMatch(signup, /ORGANIZER_INVITE_CODE|STAFF_INVITE_CODE|replace-with-a-private/);
});
