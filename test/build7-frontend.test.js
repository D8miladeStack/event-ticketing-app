import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTicketTier,
  apiRequest,
  createBooking,
  createEvent,
  listEvents,
  listMyBookings,
  listOrganizerEvents,
  publishEvent
} from '../public/js/api.js';
import {
  getSession,
  initializeSession,
  logout,
  signIn,
  signUp
} from '../public/js/session.js';
import { getAccessToken, setAccessToken } from '../public/js/authToken.js';
import { initializeOrganizerPage } from '../public/js/pages/organizer.js';
import { TokenService } from '../src/lib/token.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { AuthService } from '../src/services/authService.js';
import { BookingService } from '../src/services/bookingService.js';
import { EventService } from '../src/services/eventService.js';
import { startServer } from '../src/server.js';

const SECRET = 'build-7-test-signing-secret-with-enough-bytes';
const INVITE = 'organizer-invite-code-for-tests';
const PASSWORD = 'frontend test password';

function fakeElement() {
  return {
    nodeType: 1,
    children: [],
    addEventListener() {},
    append(...children) {
      this.children.push(...children);
    },
    setAttribute() {},
    replaceChildren(...children) {
      this.children = children;
    }
  };
}

async function createApi(t) {
  const repository = new MemoryRepository();
  const tokenService = new TokenService({ secret: SECRET });
  const authService = new AuthService({
    repository,
    tokenService,
    organizerInviteCode: INVITE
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
    appOptions: {
      repository,
      tokenService,
      authService,
      eventService,
      bookingService
    }
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const nativeFetch = globalThis.fetch;
  const nativeSessionStorage = globalThis.sessionStorage;
  const storedValues = new Map();
  globalThis.sessionStorage = {
    getItem(key) {
      return storedValues.get(key) ?? null;
    },
    setItem(key, value) {
      storedValues.set(key, String(value));
    },
    removeItem(key) {
      storedValues.delete(key);
    }
  };
  let sessionCookie = null;
  let latestAuthorization = null;
  globalThis.fetch = async (input, options = {}) => {
    const headers = new Headers(options.headers);
    latestAuthorization = headers.get('Authorization');
    const method = (options.method ?? 'GET').toUpperCase();
    if (sessionCookie) {
      headers.set('Cookie', sessionCookie);
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      headers.set('Origin', baseUrl);
    }
    const response = await nativeFetch(new URL(input, baseUrl), {
      ...options,
      headers
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      sessionCookie = /Max-Age=0/i.test(setCookie)
        ? null
        : setCookie.split(';')[0];
    }
    return response;
  };

  t.after(() => {
    globalThis.fetch = nativeFetch;
    if (nativeSessionStorage === undefined) {
      delete globalThis.sessionStorage;
    } else {
      globalThis.sessionStorage = nativeSessionStorage;
    }
    return new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });
  await logout();
  return {
    baseUrl,
    repository,
    eventService,
    getLatestAuthorization: () => latestAuthorization
  };
}

test('Build 7 frontend session uses the real API for attendee tickets and logout', async (t) => {
  const { eventService, getLatestAuthorization } = await createApi(t);
  const organizer = await eventService.createEvent('test-organizer', {
    title: 'Frontend event',
    city: 'Lagos',
    venue: 'Civic Centre',
    startsAt: '2027-12-05'
  });
  const tier = await eventService.addTicketTier('test-organizer', organizer.id, {
    name: 'General',
    priceCents: 1250,
    capacity: 5
  });
  await eventService.publishEvent('test-organizer', organizer.id);

  const session = await signUp({ email: 'browser@example.test', password: PASSWORD });
  assert.strictEqual(session.user.role, 'attendee');
  assert.strictEqual(Object.hasOwn(session, 'token'), false);
  assert.ok(getAccessToken());
  assert.strictEqual(getSession().status, 'authenticated');

  const refreshed = await initializeSession();
  assert.match(getLatestAuthorization(), /^Bearer .+/);
  assert.strictEqual(refreshed.user.email, 'browser@example.test');
  assert.strictEqual((await listEvents()).events[0].title, 'Frontend event');
  assert.strictEqual(getLatestAuthorization(), null);

  const created = await createBooking({ tierId: tier.id, quantity: 2 });
  assert.match(getLatestAuthorization(), /^Bearer .+/);
  const tickets = await listMyBookings();
  assert.strictEqual(tickets.bookings.length, 1);
  assert.strictEqual(tickets.bookings[0].reference, created.booking.reference);
  assert.strictEqual(tickets.bookings[0].eventTitle, 'Frontend event');
  assert.strictEqual(tickets.bookings[0].tierName, 'General');

  await logout();
  assert.strictEqual(getSession().status, 'anonymous');
  assert.strictEqual(getAccessToken(), null);
  await assert.rejects(
    listMyBookings(),
    (error) => error.code === 'UNAUTHENTICATED'
  );

  setAccessToken('invalid-token');
  const anonymous = await initializeSession();
  assert.strictEqual(anonymous.status, 'anonymous');
  assert.strictEqual(getAccessToken(), null);

  const signedIn = await signIn('browser@example.test', PASSWORD);
  assert.strictEqual(signedIn.user.role, 'attendee');
  assert.ok(getAccessToken());
  assert.strictEqual((await listMyBookings()).bookings.length, 1);
  await logout();
});

test('Build 7 frontend organizer session uses authenticated owned-event APIs', async (t) => {
  await createApi(t);
  const session = await signUp({
    email: 'organizer@example.test',
    password: PASSWORD,
    role: 'organizer',
    organizerInviteCode: INVITE
  });
  assert.strictEqual(session.user.role, 'organizer');

  const created = await createEvent({
    title: 'Organizer dashboard event',
    city: 'Abuja',
    venue: 'City Hall',
    startsAt: '2027-12-06'
  });
  const tier = await addTicketTier(created.event.id, {
    name: 'General',
    priceCents: 500,
    capacity: 10
  });
  assert.ok(tier.tier.id);
  assert.strictEqual((await publishEvent(created.event.id)).event.status, 'published');
  const ownedEvents = await listOrganizerEvents();
  assert.deepStrictEqual(ownedEvents.events.map((event) => event.id), [created.event.id]);
});

test('Build 7 frontend API reports network and HTTP errors without mock fallback', async (t) => {
  await createApi(t);
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  await assert.rejects(
    listEvents(),
    (error) => error.code === 'NETWORK_ERROR'
  );

  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Not allowed.' } }),
    { status: 403, headers: { 'Content-Type': 'application/json' } }
  );
  await assert.rejects(
    apiRequest('/api/protected'),
    (error) => error.code === 'FORBIDDEN' && error.status === 403
  );
  globalThis.fetch = nativeFetch;
});

test('Build 7 organizer page hides management sections until an organizer is authenticated', async (t) => {
  await createApi(t);
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: fakeElement, createTextNode: (text) => ({ nodeType: 3, text }) }
  });
  const status = fakeElement();
  const form = fakeElement();
  const list = fakeElement();
  const createSection = { hidden: true };
  const eventsSection = { hidden: true };
  const elements = new Map([
    ['#page-status', status],
    ['#event-form', form],
    ['#event-list', list],
    ['#create-event-section', createSection],
    ['#organizer-events-section', eventsSection]
  ]);
  t.after(() => {
    if (previousDocument) {
      Object.defineProperty(globalThis, 'document', previousDocument);
    } else {
      delete globalThis.document;
    }
  });

  await logout();
  await initializeOrganizerPage({ querySelector: (selector) => elements.get(selector) });

  assert.strictEqual(status.textContent, 'Log in with an organizer account to manage events.');
  assert.strictEqual(createSection.hidden, true);
  assert.strictEqual(eventsSection.hidden, true);
  assert.deepStrictEqual(list.children, []);
});
