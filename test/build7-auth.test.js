import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { TokenService } from '../src/lib/token.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { AuthService } from '../src/services/authService.js';
import { BookingService } from '../src/services/bookingService.js';
import { EventService } from '../src/services/eventService.js';
import { startServer } from '../src/server.js';

const SECRET = 'build-7-test-signing-secret-with-enough-bytes';
const INVITE = 'organizer-invite-code-for-tests';
const TEST_PASSWORD = 'a strong test password';

async function createApi(t, {
  organizerInviteCode,
  staffInviteCode,
  tokenOptions = {},
  secureCookies = false
} = {}) {
  const repository = new MemoryRepository();
  const tokenService = new TokenService({ secret: SECRET, ...tokenOptions });
  const authService = new AuthService({
    repository,
    tokenService,
    organizerInviteCode,
    staffInviteCode
  });
  const eventService = new EventService({ repository });
  const bookingService = new BookingService({
    repository,
    paymentGateway: { charge: async () => ({ success: true }) }
  });
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    logger: () => {},
    secureCookies,
    appOptions: {
      repository,
      tokenService,
      authService,
      eventService,
      bookingService
    }
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    repository,
    tokenService
  };
}

function request(baseUrl, pathname, {
  method = 'GET',
  token,
  cookie,
  origin,
  body,
  headers = {}
} = {}) {
  const requestHeaders = { ...headers };
  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }
  if (cookie) {
    requestHeaders.Cookie = cookie;
  }
  if (origin) {
    requestHeaders.Origin = origin;
  }
  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers: requestHeaders,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

async function createIdentity(repository, tokenService, role, email) {
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const user = await repository.createUser({ email, passwordHash, role });
  return {
    user,
    token: tokenService.sign(user)
  };
}

test('Build 7 signup creates attendees and sets an HttpOnly same-site session cookie', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  const response = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: '  Ada@Example.test ', password: TEST_PASSWORD }
  });
  const result = await response.json();

  assert.strictEqual(response.status, 201);
  assert.strictEqual(result.user.email, 'ada@example.test');
  assert.strictEqual(result.user.role, 'attendee');
  assert.match(result.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /^gather\.session=[^;]+;/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.doesNotMatch(cookie, /Secure/i);
  assert.strictEqual(Object.hasOwn(result.user, 'password'), false);
  assert.strictEqual(Object.hasOwn(result.user, 'passwordHash'), false);

  const credentials = await repository.getUserCredentialsByEmail('ADA@example.test');
  assert.ok(credentials.passwordHash);
  assert.strictEqual(credentials.passwordHash.includes(TEST_PASSWORD), false);
  assert.strictEqual(await verifyPassword(TEST_PASSWORD, credentials.passwordHash), true);

  const duplicate = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'ada@example.test', password: TEST_PASSWORD }
  });
  assert.strictEqual(duplicate.status, 409);
  assert.strictEqual((await duplicate.json()).error.code, 'EMAIL_TAKEN');
});

test('Build 7 refuses remote listener binding for the in-memory server', async () => {
  await assert.rejects(
    startServer({
      port: 0,
      host: '0.0.0.0',
      logger: () => {},
      appOptions: {}
    }),
    /must bind to localhost/
  );
});

test('Build 7 binds its default listener to a loopback address', async (t) => {
  const server = await startServer({
    port: 0,
    logger: () => {},
    appOptions: {}
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const address = server.address();
  assert.ok(
    address.address === '::1' ||
    address.address === '127.0.0.1' ||
    address.address.startsWith('127.')
  );
});

test('Build 7 marks session cookies Secure when deployed behind an HTTPS proxy', async (t) => {
  const { baseUrl } = await createApi(t, { secureCookies: true });
  const signup = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'secure-cookie@example.test', password: TEST_PASSWORD }
  });
  assert.match(signup.headers.get('set-cookie'), /;\s*Secure(?:;|$)/i);
});

test('Build 7 signup validates email and password and prevents public role escalation', async (t) => {
  const { baseUrl } = await createApi(t);
  for (const body of [
    { email: 'not-an-email', password: TEST_PASSWORD },
    { email: 'ada@example.test', password: 'short' },
    { email: 'ada@example.test' },
    null
  ]) {
    const response = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body
    });
    assert.strictEqual(response.status, 400);
  }

  for (const role of ['organizer', 'staff', 'administrator']) {
    const response = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: `${role}@example.test`, password: TEST_PASSWORD, role }
    });
    assert.strictEqual(response.status, 403);
    assert.strictEqual((await response.json()).error.code, 'FORBIDDEN');
  }
});

test('Build 7 organizer invitation is server-validated and consumed once under concurrency', async (t) => {
  const { baseUrl, repository } = await createApi(t, {
    organizerInviteCode: INVITE
  });
  const signup = (email) => request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: {
      email,
      password: TEST_PASSWORD,
      role: 'organizer',
      organizerInviteCode: INVITE
    }
  });

  await t.test('Build 7 staff signup requires and consumes a server-configured invitation', async (t) => {
    const { baseUrl } = await createApi(t, { staffInviteCode: 'staff-invite-for-course' });
    const missingInvite = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'staff-missing@example.test', password: TEST_PASSWORD, role: 'staff' }
    });
    assert.strictEqual(missingInvite.status, 403);

    const firstStaff = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'staff@example.test',
        password: TEST_PASSWORD,
        role: 'staff',
        staffInviteCode: 'staff-invite-for-course'
      }
    });
    assert.strictEqual(firstStaff.status, 201);
    assert.strictEqual((await firstStaff.json()).user.role, 'staff');

    const reusedInvite = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        email: 'second-staff@example.test',
        password: TEST_PASSWORD,
        role: 'staff',
        staffInviteCode: 'staff-invite-for-course'
      }
    });
    assert.strictEqual(reusedInvite.status, 403);
  });

  await t.test('Build 7 concurrent duplicate signups create exactly one account', async (t) => {
    const { baseUrl, repository } = await createApi(t);
    const signup = () => request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'race@example.test', password: TEST_PASSWORD }
    });
    const responses = await Promise.all([signup(), signup()]);

    assert.deepStrictEqual(responses.map((response) => response.status).sort(), [201, 409]);
    assert.ok(await repository.getUserByEmail('race@example.test'));
  });

  const [first, second] = await Promise.all([
    signup('first-organizer@example.test'),
    signup('second-organizer@example.test')
  ]);
  assert.deepStrictEqual([first.status, second.status].sort(), [201, 403]);
  const credentials = await repository.getUserCredentialsByEmail(
    first.status === 201
      ? 'first-organizer@example.test'
      : 'second-organizer@example.test'
  );
  assert.strictEqual(credentials.role, 'organizer');
});

test('Build 7 login gives equivalent invalid-credential errors and /me returns safe profiles', async (t) => {
  const { baseUrl } = await createApi(t);
  const signup = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'attendee@example.test', password: TEST_PASSWORD }
  });
  const profile = (await signup.json()).user;

  const login = await request(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'ATTENDEE@example.test', password: TEST_PASSWORD }
  });
  const loginResult = await login.json();
  assert.strictEqual(login.status, 200);
  assert.strictEqual(loginResult.user.id, profile.id);
  assert.match(loginResult.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.strictEqual(Object.hasOwn(loginResult.user, 'passwordHash'), false);

  const cookie = login.headers.get('set-cookie').split(';')[0];
  const me = await request(baseUrl, '/api/auth/me', { cookie });
  assert.strictEqual(me.status, 200);
  assert.deepStrictEqual(await me.json(), { user: profile });
  const bearerMe = await request(baseUrl, '/api/auth/me', { token: loginResult.token });
  assert.strictEqual(bearerMe.status, 200);
  assert.deepStrictEqual(await bearerMe.json(), { user: profile });

  const [wrongPassword, unknownEmail] = await Promise.all([
    request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'attendee@example.test', password: 'incorrect password' }
    }),
    request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'unknown@example.test', password: TEST_PASSWORD }
    })
  ]);
  const wrongResult = await wrongPassword.json();
  const unknownResult = await unknownEmail.json();
  assert.strictEqual(wrongPassword.status, 401);
  assert.strictEqual(unknownEmail.status, 401);
  assert.deepStrictEqual(wrongResult.error, unknownResult.error);
  assert.strictEqual(wrongResult.error.code, 'INVALID_CREDENTIALS');
});

test('Build 7 logout revokes the cookie session and clears the browser cookie', async (t) => {
  const { baseUrl } = await createApi(t);
  const signup = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'logout@example.test', password: TEST_PASSWORD }
  });
  const cookie = signup.headers.get('set-cookie').split(';')[0];

  const logout = await request(baseUrl, '/api/auth/logout', {
    method: 'POST',
    cookie,
    origin: baseUrl
  });
  assert.strictEqual(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/i);

  const afterLogout = await request(baseUrl, '/api/auth/me', { cookie });
  assert.strictEqual(afterLogout.status, 401);
});

test('Build 7 rejects cross-origin cookie-authenticated mutations', async (t) => {
  const { baseUrl } = await createApi(t);
  const signup = await request(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'csrf@example.test', password: TEST_PASSWORD }
  });
  const cookie = signup.headers.get('set-cookie').split(';')[0];

  const logout = await request(baseUrl, '/api/auth/logout', {
    method: 'POST',
    cookie,
    origin: 'https://attacker.example'
  });
  assert.strictEqual(logout.status, 403);
});

test('Build 7 authentication rejects missing, malformed, expired, and deleted-user tokens', async (t) => {
  let now = 1_800_000_000;
  const { baseUrl, repository, tokenService } = await createApi(t, {
    tokenOptions: {
      expiresInSeconds: 1,
      clock: () => now
    }
  });
  const { user, token } = await createIdentity(
    repository,
    tokenService,
    'attendee',
    'valid@example.test'
  );

  const noToken = await request(baseUrl, '/api/auth/me');
  const malformed = await request(baseUrl, '/api/auth/me', {
    headers: { Authorization: 'Token not-a-bearer-token' }
  });
  const edited = await request(baseUrl, '/api/auth/me', {
    token: `${token.slice(0, -1)}x`
  });
  const deletedUser = await request(baseUrl, '/api/auth/me', {
    token: tokenService.sign({ id: 'deleted-user', role: 'attendee' })
  });
  assert.deepStrictEqual(
    [noToken.status, malformed.status, edited.status, deletedUser.status],
    [401, 401, 401, 401]
  );

  const expiredToken = tokenService.sign(user);
  now += 1;
  const expired = await request(baseUrl, '/api/auth/me', { token: expiredToken });
  assert.strictEqual(expired.status, 401);
  assert.strictEqual((await expired.json()).error.code, 'UNAUTHENTICATED');
});

test('Build 7 server-side token revocation invalidates previously valid bearer tokens', async (t) => {
  const { baseUrl, repository, tokenService } = await createApi(t);
  const { user, token } = await createIdentity(
    repository,
    tokenService,
    'attendee',
    'revoke@example.test'
  );
  assert.strictEqual((await request(baseUrl, '/api/auth/me', { token })).status, 200);

  const logout = await request(baseUrl, '/api/auth/logout', {
    method: 'POST',
    token
  });
  assert.strictEqual(logout.status, 200);
  const afterLogout = await request(baseUrl, '/api/auth/me', { token });
  assert.strictEqual(afterLogout.status, 401);
  assert.ok(user.id);
});

test('Build 7 enforces role and ownership for bookings and organizer events', async (t) => {
  const { baseUrl, repository, tokenService } = await createApi(t);
  const organizerA = await createIdentity(
    repository, tokenService, 'organizer', 'organizer-a@example.test'
  );
  const organizerB = await createIdentity(
    repository, tokenService, 'organizer', 'organizer-b@example.test'
  );
  const attendeeA = await createIdentity(
    repository, tokenService, 'attendee', 'attendee-a@example.test'
  );
  const attendeeB = await createIdentity(
    repository, tokenService, 'attendee', 'attendee-b@example.test'
  );
  const createEventResponse = await request(baseUrl, '/api/events', {
    method: 'POST',
    token: organizerA.token,
    body: {
      title: 'Private owner event',
      city: 'Lagos',
      venue: 'Civic Centre',
      startsAt: '2027-12-05'
    }
  });
  const event = (await createEventResponse.json()).event;

  const attendeeCreateEvent = await request(baseUrl, '/api/events', {
    method: 'POST',
    token: attendeeA.token,
    body: {
      title: 'Not allowed',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  assert.strictEqual(attendeeCreateEvent.status, 403);

  const ownerEvents = await request(baseUrl, '/api/organizer/events', {
    token: organizerA.token
  });
  const otherEvents = await request(baseUrl, '/api/organizer/events', {
    token: organizerB.token
  });
  assert.deepStrictEqual(
    (await ownerEvents.json()).events.map((item) => item.id),
    [event.id]
  );
  assert.deepStrictEqual((await otherEvents.json()).events, []);

  for (const operation of [
    `/api/events/${event.id}/tiers`,
    `/api/events/${event.id}/publish`,
    `/api/events/${event.id}/unpublish`
  ]) {
    const response = await request(baseUrl, operation, {
      method: 'POST',
      token: organizerB.token,
      body: { name: 'General', priceCents: 500, capacity: 5 }
    });
    assert.strictEqual(response.status, 403);
    assert.strictEqual((await response.json()).error.code, 'FORBIDDEN');
  }

  const addTier = await request(baseUrl, `/api/events/${event.id}/tiers`, {
    method: 'POST',
    token: organizerA.token,
    body: { name: 'General', priceCents: 500, capacity: 5 }
  });
  const tier = (await addTier.json()).tier;
  const publish = await request(baseUrl, `/api/events/${event.id}/publish`, {
    method: 'POST',
    token: organizerA.token
  });
  assert.strictEqual(publish.status, 200);

  const forgedBooking = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    token: attendeeA.token,
    body: { tierId: tier.id, quantity: 1, userId: attendeeB.user.id }
  });
  const booking = (await forgedBooking.json()).booking;
  assert.strictEqual(forgedBooking.status, 201);
  assert.strictEqual(
    (await repository.getBookingByReference(booking.reference)).userId,
    attendeeA.user.id
  );

  const attendeeABookings = await request(baseUrl, '/api/bookings', {
    token: attendeeA.token
  });
  const attendeeBBookings = await request(baseUrl, '/api/bookings', {
    token: attendeeB.token
  });
  assert.strictEqual((await attendeeABookings.json()).bookings.length, 1);
  assert.deepStrictEqual((await attendeeBBookings.json()).bookings, []);

  const otherRead = await request(baseUrl, `/api/bookings/${booking.reference}`, {
    token: attendeeB.token
  });
  const otherCancel = await request(
    baseUrl,
    `/api/bookings/${booking.reference}/cancel`,
    { method: 'POST', token: attendeeB.token }
  );
  assert.strictEqual(otherRead.status, 403);
  assert.strictEqual(otherCancel.status, 403);

  const organizerBookingList = await request(baseUrl, '/api/bookings', {
    token: organizerA.token
  });
  assert.strictEqual(organizerBookingList.status, 403);
  const legacyIdentity = await request(baseUrl, '/api/events', {
    method: 'POST',
    headers: { 'x-user-id': organizerA.user.id },
    body: {
      title: 'Legacy identity rejected',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  assert.strictEqual(legacyIdentity.status, 401);
});
