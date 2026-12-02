import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.js';
import { MockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { TokenService } from '../src/lib/token.js';
import { hashPassword } from '../src/lib/password.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { AuthService } from '../src/services/authService.js';
import { BookingService } from '../src/services/bookingService.js';
import { EventService } from '../src/services/eventService.js';
import { WaitlistService } from '../src/services/waitlistService.js';
import { SeatService } from '../src/services/seatService.js';
import { OperationLock } from '../src/lib/operationLock.js';

const TEST_SECRET = 'build-7-test-signing-secret-with-enough-bytes';
const TEST_PASSWORD_HASH = await hashPassword('test suite password');
const apiContexts = new Map();

async function createApi(t, { paymentGateway = new MockPaymentGateway() } = {}) {
  const repository = new MemoryRepository();
  const tokenService = new TokenService({ secret: TEST_SECRET });
  const authService = new AuthService({ repository, tokenService });
  const eventService = new EventService({ repository });
  const operationLock = new OperationLock();
  const seatService = new SeatService({ repository });
  const waitlistService = new WaitlistService({ repository });
  const bookingService = new BookingService({
    repository,
    paymentGateway,
    seatService,
    operationLock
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
      bookingService,
      waitlistService,
      seatService
    }
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  apiContexts.set(baseUrl, { repository, tokenService, users: new Map() });
  t.after(() => apiContexts.delete(baseUrl));
  return {
    baseUrl,
    repository,
    paymentGateway
  };
}

async function request(baseUrl, pathname, {
  method = 'GET',
  userId,
  body,
  rawBody
} = {}) {
  const headers = {};
  if (userId !== undefined) {
    const context = apiContexts.get(baseUrl);
    let testUser = context.users.get(userId);
    if (!testUser) {
      const role = userId.toLowerCase().includes('organizer')
        ? 'organizer'
        : 'attendee';
      const profile = await context.repository.createUser({
        email: `${encodeURIComponent(userId)}@example.test`,
        passwordHash: TEST_PASSWORD_HASH,
        role
      });
      testUser = {
        profile,
        token: context.tokenService.sign(profile)
      };
      context.users.set(userId, testUser);
    }
    headers.Authorization = `Bearer ${testUser.token}`;
  }
  if (body !== undefined || rawBody !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body))
  });
}

async function createPublishedEvent(baseUrl, { capacity = 5, priceCents = 1250 } = {}) {
  const createResponse = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Lagos Tech Meetup',
      city: 'Lagos',
      venue: 'Landmark Centre',
      startsAt: '2027-12-05T17:00:00Z'
    }
  });
  assert.strictEqual(createResponse.status, 201);
  const { event } = await createResponse.json();

  const tierResponse = await request(baseUrl, `/api/events/${event.id}/tiers`, {
    method: 'POST',
    userId: 'organizer-1',
    body: { name: 'General', priceCents, capacity }
  });
  assert.strictEqual(tierResponse.status, 201);
  const { tier } = await tierResponse.json();

  const publishResponse = await request(baseUrl, `/api/events/${event.id}/publish`, {
    method: 'POST',
    userId: 'organizer-1'
  });
  assert.strictEqual(publishResponse.status, 200);
  return { event, tier };
}

async function errorBody(response) {
  return response.json();
}

test('Build 4 event routes create, configure, publish, and expose events', async (t) => {
  const { baseUrl } = await createApi(t);
  const createResponse = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Lagos Tech Meetup',
      city: 'Lagos',
      venue: 'Landmark Centre',
      startsAt: '2027-12-05T17:00:00Z'
    }
  });
  const created = await createResponse.json();
  assert.strictEqual(createResponse.status, 201);
  assert.strictEqual(created.event.status, 'draft');
  assert.strictEqual(created.event.startsAt, '2027-12-05T17:00:00Z');
  assert.deepStrictEqual(created.event.tiers, []);
  assert.strictEqual(created.event.seatsLeft, 0);

  const unpublishedSearch = await request(baseUrl, '/api/events');
  assert.deepStrictEqual(await unpublishedSearch.json(), { events: [] });

  const tierResponse = await request(baseUrl, `/api/events/${created.event.id}/tiers`, {
    method: 'POST',
    userId: 'organizer-1',
    body: { name: 'General', priceCents: 500000, capacity: 100 }
  });
  const tierData = await tierResponse.json();
  assert.strictEqual(tierResponse.status, 201);
  assert.strictEqual(tierData.tier.sold, 0);
  assert.strictEqual(tierData.tier.seatsLeft, 100);

  const publishResponse = await request(
    baseUrl,
    `/api/events/${created.event.id}/publish`,
    { method: 'POST', userId: 'organizer-1' }
  );
  assert.strictEqual((await publishResponse.json()).event.status, 'published');

  const publicEventResponse = await request(baseUrl, `/api/events/${created.event.id}`);
  const publicEvent = await publicEventResponse.json();
  assert.strictEqual(publicEventResponse.status, 200);
  assert.strictEqual(publicEvent.event.tiers[0].id, tierData.tier.id);
  assert.strictEqual(publicEvent.event.seatsLeft, 100);
});

test('event creation and tier routes reject missing or invalid fields', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  for (const body of [
    { city: 'Lagos', venue: 'Hall', startsAt: '2027-12-05' },
    { title: 'Meetup', city: 'Lagos', venue: 'Hall', startsAt: '2027-02-29' },
    null
  ]) {
    const response = await request(baseUrl, '/api/events', {
      method: 'POST',
      userId: 'organizer-1',
      ...(body === null ? { rawBody: 'null' } : { body })
    });
    assert.strictEqual(response.status, 400);
    assert.strictEqual((await errorBody(response)).error.code, 'VALIDATION');
  }
  assert.strictEqual((await repository.listEvents()).length, 0);

  const eventResponse = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Meetup',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  const { event } = await eventResponse.json();
  for (const body of [
    { name: 'General', priceCents: 1.5, capacity: 10 },
    { name: 'General', priceCents: 100, capacity: 0 },
    { name: '', priceCents: 100, capacity: 10 }
  ]) {
    const response = await request(baseUrl, `/api/events/${event.id}/tiers`, {
      method: 'POST',
      userId: 'organizer-1',
      body
    });
    assert.strictEqual(response.status, 400);
    assert.strictEqual((await errorBody(response)).error.code, 'VALIDATION');
  }
  assert.deepStrictEqual(await repository.listTiersForEvent(event.id), []);
});

test('organizer routes require identity and enforce event ownership', async (t) => {
  const { baseUrl } = await createApi(t);
  const missingIdentity = await request(baseUrl, '/api/events', {
    method: 'POST',
    body: {
      title: 'Meetup',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  assert.strictEqual(missingIdentity.status, 401);
  assert.strictEqual((await errorBody(missingIdentity)).error.code, 'UNAUTHENTICATED');

  const { event } = await createPublishedEvent(baseUrl);
  const forbidden = await request(baseUrl, `/api/events/${event.id}/unpublish`, {
    method: 'POST',
    userId: 'different-organizer'
  });
  assert.strictEqual(forbidden.status, 403);
  assert.strictEqual((await errorBody(forbidden)).error.code, 'FORBIDDEN');
});

test('draft events are visible only to their organizer and unknown events return 404', async (t) => {
  const { baseUrl } = await createApi(t);
  const response = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Draft meetup',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  const { event } = await response.json();

  const hidden = await request(baseUrl, `/api/events/${event.id}`);
  assert.strictEqual(hidden.status, 404);
  const ownerView = await request(baseUrl, `/api/events/${event.id}`, {
    userId: 'organizer-1'
  });
  assert.strictEqual(ownerView.status, 200);
  assert.strictEqual((await ownerView.json()).event.status, 'draft');

  const missing = await request(baseUrl, '/api/events/does-not-exist');
  assert.strictEqual(missing.status, 404);
  assert.strictEqual((await errorBody(missing)).error.code, 'NOT_FOUND');
});

test('events cannot be published without a tier and can be unpublished', async (t) => {
  const { baseUrl } = await createApi(t);
  const createResponse = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Meetup',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05'
    }
  });
  const { event } = await createResponse.json();
  const invalidPublish = await request(baseUrl, `/api/events/${event.id}/publish`, {
    method: 'POST',
    userId: 'organizer-1'
  });
  assert.strictEqual(invalidPublish.status, 409);
  assert.strictEqual((await errorBody(invalidPublish)).error.code, 'INVALID_STATE');

  const { tier } = await (async () => {
    const tierResponse = await request(baseUrl, `/api/events/${event.id}/tiers`, {
      method: 'POST',
      userId: 'organizer-1',
      body: { name: 'General', priceCents: 100, capacity: 2 }
    });
    return tierResponse.json();
  })();
  const publish = await request(baseUrl, `/api/events/${event.id}/publish`, {
    method: 'POST',
    userId: 'organizer-1'
  });
  assert.strictEqual(publish.status, 200);
  const unpublish = await request(baseUrl, `/api/events/${event.id}/unpublish`, {
    method: 'POST',
    userId: 'organizer-1'
  });
  assert.strictEqual((await unpublish.json()).event.status, 'draft');
  assert.deepStrictEqual(await (await request(baseUrl, '/api/events')).json(), {
    events: []
  });
  const booking = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  assert.strictEqual(booking.status, 409);
  assert.strictEqual((await errorBody(booking)).error.code, 'INVALID_STATE');
});

test('event search filters and sorts published events through the API', async (t) => {
  const { baseUrl } = await createApi(t);
  const first = await createPublishedEvent(baseUrl, { capacity: 3, priceCents: 500 });
  const createSecond = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    body: {
      title: 'Music Night',
      city: 'Abuja',
      venue: 'City Hall',
      startsAt: '2027-12-06'
    }
  });
  const secondEvent = (await createSecond.json()).event;
  const secondTier = await request(baseUrl, `/api/events/${secondEvent.id}/tiers`, {
    method: 'POST',
    userId: 'organizer-1',
    body: { name: 'VIP', priceCents: 1000, capacity: 2 }
  });
  assert.strictEqual(secondTier.status, 201);
  await request(baseUrl, `/api/events/${secondEvent.id}/publish`, {
    method: 'POST',
    userId: 'organizer-1'
  });

  const filteredResponse = await request(
    baseUrl,
    '/api/events?city=lagos&from=2027-12-05&to=2027-12-05&maxPriceCents=500&sort=price'
  );
  const filtered = await filteredResponse.json();
  assert.strictEqual(filteredResponse.status, 200);
  assert.deepStrictEqual(filtered.events.map((event) => event.id), [first.event.id]);

  const sortedResponse = await request(baseUrl, '/api/events?sort=availability');
  const sorted = await sortedResponse.json();
  assert.strictEqual(sorted.events[0].id, first.event.id);

  const invalid = await request(baseUrl, '/api/events?maxPriceCents=1.5');
  assert.strictEqual(invalid.status, 400);
  assert.strictEqual((await errorBody(invalid)).error.code, 'VALIDATION');
});

test('booking route creates exact-capacity bookings and rejects invalid quantities', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  const { tier } = await createPublishedEvent(baseUrl, { capacity: 2, priceCents: 750 });
  const exact = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 2 }
  });
  const exactData = await exact.json();
  assert.strictEqual(exact.status, 201);
  assert.strictEqual(exactData.booking.status, 'pending');
  assert.strictEqual(exactData.booking.amountCents, 1500);
  assert.match(exactData.booking.reference, /^[A-Z0-9-]+$/);

  for (const quantity of [0, -1, 1.5, '1', 11, null]) {
    const response = await request(baseUrl, '/api/bookings', {
      method: 'POST',
      userId: 'attendee-2',
      body: { tierId: tier.id, quantity }
    });
    assert.strictEqual(response.status, 400, `quantity ${quantity}`);
    assert.strictEqual((await errorBody(response)).error.code, 'VALIDATION');
  }
  assert.strictEqual((await repository.getTier(tier.id)).sold, 2);
});

test('booking rejects unknown tiers, missing identity, and sold-out inventory', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  const missingIdentity = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    body: { tierId: 'tier-1', quantity: 1 }
  });
  assert.strictEqual(missingIdentity.status, 401);

  const unknownTier = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: 'unknown-tier', quantity: 1 }
  });
  assert.strictEqual(unknownTier.status, 404);

  const { tier } = await createPublishedEvent(baseUrl, { capacity: 1 });
  const first = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  assert.strictEqual(first.status, 201);
  const soldOut = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-2',
    body: { tierId: tier.id, quantity: 1 }
  });
  assert.strictEqual(soldOut.status, 409);
  assert.strictEqual((await errorBody(soldOut)).error.code, 'SOLD_OUT');
  assert.strictEqual((await repository.getTier(tier.id)).sold, 1);
});

test('concurrent bookings cannot oversell a ticket tier', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  const { tier } = await createPublishedEvent(baseUrl, { capacity: 1 });
  const responses = await Promise.all(['attendee-1', 'attendee-2'].map((userId) =>
    request(baseUrl, '/api/bookings', {
      method: 'POST',
      userId,
      body: { tierId: tier.id, quantity: 1 }
    })
  ));
  assert.deepStrictEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.strictEqual((await repository.getTier(tier.id)).sold, 1);
  assert.strictEqual((await repository.listBookings()).length, 1);
});

test('booking retrieval enforces ownership and reports unknown references', async (t) => {
  const { baseUrl } = await createApi(t);
  const { tier } = await createPublishedEvent(baseUrl);
  const bookingResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const { booking } = await bookingResponse.json();

  const owner = await request(baseUrl, `/api/bookings/${booking.reference}`, {
    userId: 'attendee-1'
  });
  assert.strictEqual(owner.status, 200);
  assert.strictEqual((await owner.json()).booking.reference, booking.reference);

  const forbidden = await request(baseUrl, `/api/bookings/${booking.reference}`, {
    userId: 'attendee-2'
  });
  assert.strictEqual(forbidden.status, 403);
  assert.strictEqual((await errorBody(forbidden)).error.code, 'FORBIDDEN');

  const missing = await request(baseUrl, '/api/bookings/missing-reference', {
    userId: 'attendee-1'
  });
  assert.strictEqual(missing.status, 404);
});

test('declined payment leaves booking pending and successful retry pays once', async (t) => {
  let chargeCount = 0;
  const paymentGateway = {
    async charge(paymentToken, amountCents) {
      chargeCount++;
      assert.strictEqual(amountCents, 2500);
      return new MockPaymentGateway().charge(paymentToken, amountCents);
    }
  };
  const { baseUrl } = await createApi(t, { paymentGateway });
  const { tier } = await createPublishedEvent(baseUrl, { priceCents: 2500 });
  const bookingResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const { booking } = await bookingResponse.json();
  const path = `/api/bookings/${booking.reference}/pay`;

  const declined = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-1',
    body: { paymentToken: 'tok_declined' }
  });
  assert.strictEqual(declined.status, 402);
  assert.strictEqual((await errorBody(declined)).error.code, 'PAYMENT_DECLINED');

  const retry = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-1',
    body: { paymentToken: 'tok_success' }
  });
  assert.strictEqual(retry.status, 200);
  assert.strictEqual((await retry.json()).booking.status, 'paid');

  const repeat = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-1',
    body: { paymentToken: 'tok_success' }
  });
  assert.strictEqual(repeat.status, 409);
  assert.strictEqual((await errorBody(repeat)).error.code, 'INVALID_TRANSITION');
  assert.strictEqual(chargeCount, 2);
});

test('payment refuses card numbers, invalid tokens, and non-owners', async (t) => {
  let chargeCount = 0;
  const paymentGateway = {
    async charge(token, amount) {
      chargeCount++;
      return new MockPaymentGateway().charge(token, amount);
    }
  };
  const { baseUrl } = await createApi(t, { paymentGateway });
  const { tier } = await createPublishedEvent(baseUrl);
  const bookingResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const { booking } = await bookingResponse.json();
  const path = `/api/bookings/${booking.reference}/pay`;

  const cardNumber = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-1',
    body: { cardNumber: '4111111111111111', paymentToken: 'tok_success' }
  });
  assert.strictEqual(cardNumber.status, 400);
  assert.strictEqual(chargeCount, 0);

  const invalidToken = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-1',
    body: { paymentToken: 'invalid' }
  });
  assert.strictEqual(invalidToken.status, 400);
  assert.strictEqual(chargeCount, 1);

  const forbidden = await request(baseUrl, path, {
    method: 'POST',
    userId: 'attendee-2',
    body: { paymentToken: 'tok_success' }
  });
  assert.strictEqual(forbidden.status, 403);
  assert.strictEqual(chargeCount, 1);
});

test('concurrent payment attempts charge a booking at most once', async (t) => {
  let chargeCount = 0;
  const paymentGateway = {
    async charge() {
      chargeCount++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { success: true };
    }
  };
  const { baseUrl } = await createApi(t, { paymentGateway });
  const { tier } = await createPublishedEvent(baseUrl);
  const bookingResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const { booking } = await bookingResponse.json();
  const path = `/api/bookings/${booking.reference}/pay`;

  const responses = await Promise.all([
    request(baseUrl, path, {
      method: 'POST',
      userId: 'attendee-1',
      body: { paymentToken: 'tok_success' }
    }),
    request(baseUrl, path, {
      method: 'POST',
      userId: 'attendee-1',
      body: { paymentToken: 'tok_success' }
    })
  ]);
  assert.deepStrictEqual(responses.map((response) => response.status).sort(), [200, 409]);
  assert.strictEqual(chargeCount, 1);
});

test('authenticated attendee can accept a waitlist offer and pay its pending booking', async (t) => {
  const { baseUrl } = await createApi(t);
  const { tier } = await createPublishedEvent(baseUrl, { capacity: 1 });
  const bookingResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const { booking } = await bookingResponse.json();
  const joined = await request(baseUrl, '/api/waitlist', {
    method: 'POST',
    userId: 'attendee-2',
    body: { tierId: tier.id }
  });
  assert.equal(joined.status, 201);

  const cancelled = await request(baseUrl, `/api/bookings/${booking.reference}/cancel`, {
    method: 'POST',
    userId: 'attendee-1'
  });
  assert.equal(cancelled.status, 200);
  const offersResponse = await request(baseUrl, '/api/waitlist/offers', {
    userId: 'attendee-2'
  });
  const { offers } = await offersResponse.json();
  assert.equal(offers.length, 1);

  const acceptResponse = await request(baseUrl, `/api/waitlist/offers/${offers[0].id}/accept`, {
    method: 'POST',
    userId: 'attendee-2'
  });
  assert.equal(acceptResponse.status, 200);
  const accepted = await acceptResponse.json();
  assert.equal(accepted.booking.status, 'pending');

  const paymentResponse = await request(baseUrl, `/api/bookings/${accepted.booking.reference}/pay`, {
    method: 'POST',
    userId: 'attendee-2',
    body: { paymentToken: 'tok_success' }
  });
  assert.equal(paymentResponse.status, 200);
  assert.equal((await paymentResponse.json()).booking.status, 'paid');
});

test('cancellation restores capacity, refunds paid bookings, and protects ownership', async (t) => {
  const { baseUrl, repository } = await createApi(t);
  const { tier } = await createPublishedEvent(baseUrl, { capacity: 2 });
  const firstResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const firstBooking = (await firstResponse.json()).booking;

  const forbidden = await request(
    baseUrl,
    `/api/bookings/${firstBooking.reference}/cancel`,
    { method: 'POST', userId: 'attendee-2' }
  );
  assert.strictEqual(forbidden.status, 403);

  const cancelResponse = await request(
    baseUrl,
    `/api/bookings/${firstBooking.reference}/cancel`,
    { method: 'POST', userId: 'attendee-1' }
  );
  assert.strictEqual(cancelResponse.status, 200);
  assert.strictEqual((await cancelResponse.json()).booking.status, 'cancelled');
  assert.strictEqual((await repository.getTier(tier.id)).sold, 0);

  const paidResponse = await request(baseUrl, '/api/bookings', {
    method: 'POST',
    userId: 'attendee-1',
    body: { tierId: tier.id, quantity: 1 }
  });
  const paidBooking = (await paidResponse.json()).booking;
  await request(baseUrl, `/api/bookings/${paidBooking.reference}/pay`, {
    method: 'POST',
    userId: 'attendee-1',
    body: { paymentToken: 'tok_success' }
  });
  const cancelPaid = await request(
    baseUrl,
    `/api/bookings/${paidBooking.reference}/cancel`,
    { method: 'POST', userId: 'attendee-1' }
  );
  assert.strictEqual(cancelPaid.status, 200);
  const paidCancellation = await cancelPaid.json();
  assert.strictEqual(paidCancellation.booking.status, 'refunded');
  assert.strictEqual(paidCancellation.refund.refundCents, paidCancellation.booking.amountCents);
  assert.strictEqual((await repository.getTier(tier.id)).sold, 0);
});

test('cancellation rejects unknown booking references', async (t) => {
  const { baseUrl } = await createApi(t);
  const response = await request(baseUrl, '/api/bookings/not-a-reference/cancel', {
    method: 'POST',
    userId: 'attendee-1'
  });
  assert.strictEqual(response.status, 404);
  assert.strictEqual((await errorBody(response)).error.code, 'NOT_FOUND');
});

test('API returns structured malformed JSON, unknown route, and method errors', async (t) => {
  const { baseUrl } = await createApi(t);
  const malformed = await request(baseUrl, '/api/events', {
    method: 'POST',
    userId: 'organizer-1',
    rawBody: '{"title":'
  });
  assert.strictEqual(malformed.status, 400);
  assert.deepStrictEqual(await errorBody(malformed), {
    error: { code: 'INVALID_JSON', message: 'Malformed JSON request body.' }
  });

  const unknown = await request(baseUrl, '/api/not-a-route');
  assert.strictEqual(unknown.status, 404);
  assert.strictEqual((await errorBody(unknown)).error.code, 'NOT_FOUND');

  const wrongMethod = await request(baseUrl, '/api/events', { method: 'DELETE' });
  assert.strictEqual(wrongMethod.status, 405);
  assert.strictEqual((await errorBody(wrongMethod)).error.code, 'METHOD_NOT_ALLOWED');
});