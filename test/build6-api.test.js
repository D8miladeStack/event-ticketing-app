import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMockApi,
  listEvents,
  getEvent,
  createBooking,
  pay,
  MOCK_BOOKING_HOLD_MS
} from '../public/js/mockApi.js';
import { mockEvents } from '../public/js/mockData.js';

function createSingleTierEvents({
  capacity = 3,
  sold = 0,
  priceCents = 250000,
  startsAt = '2026-12-05T17:00:00.000Z'
} = {}) {
  return [{
    id: 'event-test',
    title: 'Test Concert',
    city: 'Lagos',
    venue: 'Test Hall',
    startsAt,
    status: 'published',
    tiers: [{
      id: 'tier-test',
      name: 'General',
      priceCents,
      capacity,
      sold
    }]
  }];
}

async function expectApiError(code, operation) {
  await assert.rejects(operation, (error) => {
    assert.strictEqual(error.code, code);
    assert.deepStrictEqual(error.body.error, {
      code,
      message: error.message
    });
    return true;
  });
}

test('Build 6 mock API returns documented response wrappers and published events only', async () => {
  const result = await listEvents();

  assert.ok(Array.isArray(result.events));
  assert.ok(result.events.length > 0);
  assert.ok(result.events.every((event) => event.status === 'published'));
  assert.ok(result.events.every((event) =>
    Number.isSafeInteger(event.seatsLeft) &&
    event.tiers.every((tier) => Number.isSafeInteger(tier.seatsLeft))
  ));

  const detail = await getEvent('event-lagos-tech');
  assert.strictEqual(detail.event.id, 'event-lagos-tech');
  assert.strictEqual(detail.event.tiers[0].seatsLeft, 3);
});

test('Build 6 mock API searches titles and venues and filters cities case-insensitively', async () => {
  assert.deepStrictEqual(
    (await listEvents({ q: 'JAZZ' })).events.map((event) => event.title),
    ['Abuja Jazz Night']
  );
  assert.deepStrictEqual(
    (await listEvents({ q: 'jazz hall' })).events.map((event) => event.id),
    ['event-abuja-jazz']
  );
  assert.ok(
    (await listEvents({ city: 'lagos' })).events.every((event) => event.city === 'Lagos')
  );
});

test('Build 6 mock API filters maximum price by cheapest tier and excludes tierless events', async () => {
  const result = await listEvents({ maxPriceCents: 150000 }, 'price');

  assert.ok(result.events.length > 0);
  assert.ok(result.events.every((event) =>
    event.cheapestPriceCents !== null &&
    event.cheapestPriceCents <= 150000
  ));
  assert.deepStrictEqual(
    result.events.map((event) => event.cheapestPriceCents),
    [...result.events.map((event) => event.cheapestPriceCents)].sort((a, b) => a - b)
  );

  const api = createMockApi({
    events: [
      ...createSingleTierEvents({ priceCents: 100000 }),
      {
        id: 'event-no-tiers',
        title: 'No Tier Event',
        city: 'Lagos',
        venue: 'Community Hall',
        startsAt: '2026-12-06T17:00:00.000Z',
        status: 'published',
        tiers: []
      }
    ]
  });
  assert.deepStrictEqual(
    (await api.listEvents({ maxPriceCents: 150000 })).events.map((event) => event.id),
    ['event-test']
  );
});

test('Build 6 mock API sorts by date, price, and available seats without mutating fixtures', async () => {
  const original = structuredClone(mockEvents);

  const dateResults = await listEvents({}, 'date');
  const priceResults = await listEvents({}, 'price');
  const availabilityResults = await listEvents({}, 'availability');

  assert.deepStrictEqual(
    dateResults.events.slice(0, 2).map((event) => event.title),
    ['Enugu Comedy Night', 'Abuja Jazz Night']
  );
  assert.deepStrictEqual(
    dateResults.events.filter((event) => event.startsAt.startsWith('2026-12-05'))
      .map((event) => event.title),
    ['Abuja Jazz Night', 'Lagos Tech Meetup']
  );
  assert.deepStrictEqual(
    priceResults.events.slice(0, 3).map((event) => event.cheapestPriceCents),
    [0, 120000, 150000]
  );
  assert.deepStrictEqual(
    availabilityResults.events.map((event) => event.seatsLeft),
    [...availabilityResults.events.map((event) => event.seatsLeft)]
      .sort((left, right) => right - left)
  );
  assert.deepStrictEqual(mockEvents, original);
});

test('Build 6 mock API includes date-only upper-bound events and rejects invalid criteria', async () => {
  const api = createMockApi({ events: createSingleTierEvents() });

  assert.strictEqual(
    (await api.listEvents({ to: '2026-12-05' })).events.length,
    1
  );
  await expectApiError('VALIDATION', api.listEvents({ from: '2026-02-30' }));
  await expectApiError('VALIDATION', api.listEvents({ maxPriceCents: 2.5 }));
  await expectApiError('VALIDATION', api.listEvents({}, 'random'));
  await expectApiError('VALIDATION', api.listEvents({ maxPriceCents: '250000.5' }));
});

test('Build 6 mock API returns a not-found error for unknown or unpublished events', async () => {
  const api = createMockApi({
    events: [{
      id: 'draft-event',
      title: 'Draft event',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2026-12-05T17:00:00.000Z',
      status: 'draft',
      tiers: []
    }]
  });

  await expectApiError('NOT_FOUND', api.getEvent('missing'));
  await expectApiError('NOT_FOUND', api.getEvent('draft-event'));
  assert.deepStrictEqual(await api.listEvents(), { events: [] });
});

test('Build 6 mock API validates quantities and sold-out inventory without changing state', async () => {
  const api = createMockApi({
    events: createSingleTierEvents({ capacity: 1, sold: 1 })
  });
  for (const quantity of [0, -1, 1.5, 11, '1']) {
    await expectApiError(
      'VALIDATION',
      api.createBooking({ tierId: 'tier-test', quantity })
    );
  }
  await expectApiError(
    'SOLD_OUT',
    api.createBooking({ tierId: 'tier-test', quantity: 1 })
  );
  assert.strictEqual((await api.getEvent('event-test')).event.tiers[0].seatsLeft, 0);
});

test('Build 6 mock API books whole-cent totals and updates availability', async () => {
  const api = createMockApi({ events: createSingleTierEvents() });
  const result = await api.createBooking({ tierId: 'tier-test', quantity: 2 });

  assert.strictEqual(result.booking.status, 'pending');
  assert.strictEqual(result.booking.quantity, 2);
  assert.strictEqual(result.booking.amountCents, 500000);
  assert.strictEqual(Date.parse(result.booking.holdExpiresAt) - Date.parse(result.booking.createdAt), MOCK_BOOKING_HOLD_MS);
  assert.strictEqual((await api.getEvent('event-test')).event.tiers[0].seatsLeft, 1);
  await expectApiError(
    'SOLD_OUT',
    api.createBooking({ tierId: 'tier-test', quantity: 2 })
  );
});

test('Build 6 mock API leaves declined bookings pending for retry and rejects duplicate payment', async () => {
  const api = createMockApi({ events: createSingleTierEvents() });
  const { booking } = await api.createBooking({ tierId: 'tier-test', quantity: 1 });

  await expectApiError('PAYMENT_DECLINED', api.pay(booking.reference, 'tok_declined'));
  assert.strictEqual((await api.getEvent('event-test')).event.tiers[0].seatsLeft, 2);

  const paid = await api.pay(booking.reference, 'tok_success');
  assert.strictEqual(paid.booking.status, 'paid');
  assert.strictEqual(paid.booking.reference, booking.reference);
  await expectApiError('INVALID_TRANSITION', api.pay(booking.reference, 'tok_success'));
});

test('Build 6 mock API rejects cancelled bookings and invalid payment tokens', async () => {
  const cancelledBooking = {
    id: 'booking-cancelled',
    reference: 'TKT-CANCEL01',
    eventId: 'event-test',
    tierId: 'tier-test',
    quantity: 1,
    amountCents: 250000,
    status: 'cancelled',
    createdAt: '2026-12-01T00:00:00.000Z',
    holdExpiresAt: '2026-12-01T00:10:00.000Z'
  };
  const api = createMockApi({
    events: createSingleTierEvents(),
    bookings: [cancelledBooking]
  });

  await expectApiError('INVALID_TRANSITION', api.pay(cancelledBooking.reference, 'tok_success'));
  const { booking } = await api.createBooking({ tierId: 'tier-test', quantity: 1 });
  await expectApiError('VALIDATION', api.pay(booking.reference, 'real-card-number'));
});

test('Build 6 mock API expires holds, releases inventory, and rejects late payment', async () => {
  let currentTime = Date.parse('2026-12-01T00:00:00.000Z');
  const api = createMockApi({
    events: createSingleTierEvents({ capacity: 1 }),
    now: () => currentTime,
    holdDurationMs: 1000
  });
  const { booking } = await api.createBooking({ tierId: 'tier-test', quantity: 1 });

  currentTime += 1000;
  await expectApiError('INVALID_TRANSITION', api.pay(booking.reference, 'tok_success'));
  assert.strictEqual((await api.getEvent('event-test')).event.tiers[0].seatsLeft, 1);
});
