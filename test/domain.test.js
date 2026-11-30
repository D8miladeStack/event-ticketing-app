import test from 'node:test';
import assert from 'node:assert/strict';

import { DomainError } from '../src/domain/errors.js';
import { newId, newReference } from '../src/domain/ids.js';
import {
  addTicketTier,
  bookTickets,
  cancelBooking,
  createEvent,
  createStore,
  findBookingByReference,
  joinWaitlist,
  listEventSummaries,
  publishEvent,
  unpublishEvent
} from '../src/domain/inventory.js';
import { filterEvents, searchEvents, sortEvents } from '../src/domain/eventSearch.js';
import { mergeSort } from '../src/domain/sorting.js';
import { WaitlistQueue } from '../src/domain/waitlistQueue.js';

function expectDomainError(code, operation) {
  assert.throws(operation, (error) => {
    assert.ok(error instanceof DomainError);
    assert.strictEqual(error.code, code);
    return true;
  });
}

function createPublishedEvent(store, options = {}) {
  const event = createEvent(store, {
    title: options.title ?? 'Lagos Tech Meetup',
    city: options.city ?? 'Lagos',
    venue: options.venue ?? 'Civic Centre',
    date: options.date ?? '2026-12-05T17:00:00.000Z'
  });
  const tiers = (options.tiers ?? [
    { name: 'General', priceCents: 500_000, capacity: 3 }
  ]).map((tier) => addTicketTier(store, event.id, tier));
  publishEvent(store, event.id);
  return { event, tiers };
}

test('Build 1 ids and booking references are generated without Math.random', () => {
  const ids = new Map();
  const firstId = newId(ids);
  ids.set(firstId, true);

  assert.match(firstId, /^[0-9a-f-]{36}$/i);
  assert.notStrictEqual(newId(ids), firstId);
  assert.match(newReference(), /^TKT-[A-Z0-9]{8}$/);
});

test('WaitlistQueue provides FIFO operations and handles empty queues', () => {
  const queue = new WaitlistQueue();

  assert.strictEqual(queue.isEmpty(), true);
  assert.strictEqual(queue.peek(), null);
  assert.strictEqual(queue.dequeue(), null);
  queue.enqueue('first');
  queue.enqueue('second');
  assert.strictEqual(queue.length, 2);
  assert.strictEqual(queue.peek(), 'first');
  assert.strictEqual(queue.dequeue(), 'first');
  assert.deepStrictEqual(queue.toArray(), ['second']);
  assert.strictEqual(queue.dequeue(), 'second');
  assert.strictEqual(queue.isEmpty(), true);
});

test('mergeSort returns a stable sorted copy and preserves its input', () => {
  const input = [
    { key: 2, order: 'first' },
    { key: 1, order: 'middle' },
    { key: 2, order: 'last' }
  ];
  const sorted = mergeSort(input, (left, right) => left.key - right.key);

  assert.notStrictEqual(sorted, input);
  assert.deepStrictEqual(sorted.map((item) => item.order), [
    'middle',
    'first',
    'last'
  ]);
  assert.deepStrictEqual(input.map((item) => item.order), [
    'first',
    'middle',
    'last'
  ]);
  assert.deepStrictEqual(mergeSort([], () => 0), []);
});

test('mergeSort rejects invalid inputs with VALIDATION', () => {
  expectDomainError('VALIDATION', () => mergeSort(null, () => 0));
  expectDomainError('VALIDATION', () => mergeSort([], null));
});

test('S02 creates a uniquely identified draft hidden from public summaries', () => {
  const store = createStore();
  const first = createEvent(store, {
    title: 'First event',
    city: 'Lagos',
    venue: 'Hall A',
    date: '2026-12-05'
  });
  const second = createEvent(store, {
    title: 'Second event',
    city: 'Abuja',
    venue: 'Hall B',
    date: '2026-12-06'
  });

  assert.notStrictEqual(first.id, second.id);
  assert.strictEqual(first.status, 'draft');
  assert.deepStrictEqual(listEventSummaries(store), []);
  assert.strictEqual(listEventSummaries(store, { publishedOnly: false }).length, 2);
});

test('S02 rejects missing event fields and impossible dates without saving', () => {
  const store = createStore();
  const invalidEvents = [
    { city: 'Lagos', venue: 'Hall', date: '2026-12-05' },
    { title: 'Event', venue: 'Hall', date: '2026-12-05' },
    { title: 'Event', city: 'Lagos', venue: 'Hall', date: '2026-02-30' }
  ];

  for (const event of invalidEvents) {
    expectDomainError('VALIDATION', () => createEvent(store, event));
  }
  assert.strictEqual(store.events.size, 0);
});

test('S03 saves a ticket tier with integer-cent price and accurate inventory', () => {
  const store = createStore();
  const event = createEvent(store, {
    title: 'Conference',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2026-11-01'
  });
  const tier = addTicketTier(store, event.id, {
    name: 'General',
    priceCents: 500_000,
    capacity: 100
  });

  assert.strictEqual(tier.sold, 0);
  assert.strictEqual(tier.capacity - tier.sold, 100);
});

test('S03 rejects fractional prices and non-positive or fractional capacities', () => {
  const store = createStore();
  const event = createEvent(store, {
    title: 'Conference',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2026-11-01'
  });

  expectDomainError('VALIDATION', () => addTicketTier(store, event.id, {
    name: 'General',
    priceCents: 50.5,
    capacity: 10
  }));
  for (const capacity of [0, -1, 1.5]) {
    expectDomainError('VALIDATION', () => addTicketTier(store, event.id, {
      name: 'General',
      priceCents: 500,
      capacity
    }));
  }
  assert.strictEqual(store.tiers.size, 0);
});

test('S03 reports NOT_FOUND when adding a tier to an unknown event', () => {
  const store = createStore();
  expectDomainError('NOT_FOUND', () => addTicketTier(store, 'missing', {
    name: 'General',
    priceCents: 500,
    capacity: 10
  }));
});

test('S04 publishes only events with tiers and hides them after unpublishing', () => {
  const store = createStore();
  const event = createEvent(store, {
    title: 'Conference',
    city: 'Lagos',
    venue: 'Main Hall',
    date: '2026-11-01'
  });

  expectDomainError('INVALID_STATE', () => publishEvent(store, event.id));
  assert.deepStrictEqual(listEventSummaries(store), []);

  addTicketTier(store, event.id, {
    name: 'General',
    priceCents: 500,
    capacity: 10
  });
  publishEvent(store, event.id);
  assert.strictEqual(listEventSummaries(store).length, 1);
  expectDomainError('INVALID_STATE', () => publishEvent(store, event.id));

  unpublishEvent(store, event.id);
  assert.deepStrictEqual(listEventSummaries(store), []);
  assert.strictEqual(listEventSummaries(store, { publishedOnly: false }).length, 1);
  const tierId = store.events.get(event.id).tierIds[0];
  expectDomainError('INVALID_STATE', () => bookTickets(store, event.id, tierId, 1));
  expectDomainError('INVALID_STATE', () => unpublishEvent(store, event.id));
});

test('S05 searches title and venue case-insensitively and filters city case-insensitively', () => {
  const store = createStore();
  createPublishedEvent(store, { title: 'Lagos Tech Meetup', city: 'Lagos' });
  createPublishedEvent(store, {
    title: 'Abuja Night',
    city: 'Abuja',
    venue: 'Jazz Pavilion'
  });
  const summaries = listEventSummaries(store);

  assert.deepStrictEqual(filterEvents(summaries, { q: 'JAZZ' }).map((event) => event.title), [
    'Abuja Night'
  ]);
  assert.deepStrictEqual(filterEvents(summaries, { q: 'TECH' }).map((event) => event.title), [
    'Lagos Tech Meetup'
  ]);
  assert.deepStrictEqual(filterEvents(summaries, { city: 'lagos' }).map((event) => event.city), [
    'Lagos'
  ]);
});

test('S05 filters by the cheapest tier price and excludes events without tiers', () => {
  const store = createStore();
  createPublishedEvent(store, {
    title: 'Affordable',
    tiers: [
      { name: 'VIP', priceCents: 900, capacity: 2 },
      { name: 'General', priceCents: 300, capacity: 3 }
    ]
  });
  const eventWithoutTiers = createEvent(store, {
    title: 'No tiers',
    city: 'Lagos',
    venue: 'Hall',
    date: '2026-12-07'
  });
  const summaries = listEventSummaries(store, { publishedOnly: false });
  const result = searchEvents(summaries, { maxPriceCents: 300 }, 'price');

  assert.deepStrictEqual(result.map((event) => event.title), ['Affordable']);
  assert.strictEqual(result.some((event) => event.id === eventWithoutTiers.id), false);
});

test('S05 sorts same-day events by title and uses availability and price order', () => {
  const store = createStore();
  createPublishedEvent(store, {
    title: 'Zulu',
    date: '2026-12-05T08:00:00Z',
    tiers: [{ name: 'General', priceCents: 100, capacity: 2 }]
  });
  createPublishedEvent(store, {
    title: 'Alpha',
    date: '2026-12-05T17:00:00Z',
    tiers: [{ name: 'General', priceCents: 50, capacity: 5 }]
  });
  createEvent(store, {
    title: 'No price',
    city: 'Lagos',
    venue: 'Hall',
    date: '2026-12-06'
  });
  const summaries = listEventSummaries(store, { publishedOnly: false });

  assert.deepStrictEqual(sortEvents(summaries, 'date').map((event) => event.title), [
    'Alpha', 'Zulu', 'No price'
  ]);
  assert.deepStrictEqual(sortEvents(summaries, 'price').map((event) => event.title), [
    'Alpha', 'Zulu', 'No price'
  ]);
  assert.deepStrictEqual(sortEvents(summaries, 'availability').map((event) => event.title), [
    'Alpha', 'Zulu', 'No price'
  ]);
});

test('S05 date-only upper bounds include events later on that day', () => {
  const store = createStore();
  createPublishedEvent(store, {
    title: 'Evening event',
    date: '2026-12-05T17:00:00.000Z'
  });
  const summaries = listEventSummaries(store);
  assert.strictEqual(filterEvents(summaries, { to: '2026-12-05' }).length, 1);
  assert.strictEqual(filterEvents(summaries, {
    from: '2026-12-06',
    to: '2026-12-07'
  }).length, 0);
});

test('S05 rejects bad dates, fractional prices, and unknown sort options', () => {
  const summaries = [];
  expectDomainError('VALIDATION', () => filterEvents(summaries, { from: '2026-02-30' }));
  expectDomainError('VALIDATION', () => filterEvents(summaries, { maxPriceCents: 1.5 }));
  expectDomainError('VALIDATION', () => sortEvents(summaries, 'random'));
});

test('S05 filtering and sorting return new lists without changing the source', () => {
  const store = createStore();
  createPublishedEvent(store, { title: 'Zulu' });
  createPublishedEvent(store, { title: 'Alpha', date: '2027-01-01' });
  const summaries = listEventSummaries(store);
  const originalIds = summaries.map((event) => event.id);

  const filtered = filterEvents(summaries, { city: 'Lagos' });
  const sorted = sortEvents(summaries, 'date');
  assert.notStrictEqual(filtered, summaries);
  assert.notStrictEqual(sorted, summaries);
  assert.deepStrictEqual(summaries.map((event) => event.id), originalIds);
  assert.deepStrictEqual(filterEvents([], {}).length, 0);
  assert.deepStrictEqual(sortEvents([], 'price'), []);
});

test('S05 supports onlyAvailable and reports invalid criteria with VALIDATION', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 1 }]
  });
  bookTickets(store, event.id, tiers[0].id, 1);
  assert.deepStrictEqual(
    filterEvents(listEventSummaries(store), { onlyAvailable: true }),
    []
  );
  expectDomainError('VALIDATION', () => filterEvents([], { onlyAvailable: 'yes' }));
  expectDomainError('VALIDATION', () => filterEvents([], { from: '2026-12-05', to: '2026-12-04' }));
});

test('S06 creates a pending booking with exact cents and decrements available seats', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 125, capacity: 3 }]
  });

  const booking = bookTickets(store, event.id, tiers[0].id, 2);
  assert.strictEqual(booking.status, 'pending');
  assert.strictEqual(booking.quantity, 2);
  assert.strictEqual(booking.amountCents, 250);
  assert.strictEqual(tiers[0].capacity - tiers[0].sold, 1);
  assert.strictEqual(findBookingByReference(store, booking.reference), booking);
});

test('S06 rejects over-capacity bookings with SOLD_OUT and no state change', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 1 }]
  });
  bookTickets(store, event.id, tiers[0].id, 1);

  expectDomainError('SOLD_OUT', () => bookTickets(store, event.id, tiers[0].id, 1));
  assert.strictEqual(store.bookings.size, 1);
  assert.strictEqual(tiers[0].sold, 1);
});

test('S06 accepts only positive whole ticket quantities up to ten', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 30 }]
  });

  for (const quantity of [0, -1, 1.5, 11, '2', NaN]) {
    expectDomainError('VALIDATION', () => bookTickets(store, event.id, tiers[0].id, quantity));
  }
  assert.strictEqual(store.bookings.size, 0);
  assert.strictEqual(tiers[0].sold, 0);
});

test('S06 rejects totals outside the safe whole-cent range without changing inventory', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{
      name: 'General',
      priceCents: Number.MAX_SAFE_INTEGER,
      capacity: 10
    }]
  });

  expectDomainError(
    'VALIDATION',
    () => bookTickets(store, event.id, tiers[0].id, 2)
  );
  assert.strictEqual(tiers[0].sold, 0);
  assert.strictEqual(store.bookings.size, 0);
});

test('cancellation restores capacity and promotes only a fitting queue head', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 4 }]
  });
  const largeBooking = bookTickets(store, event.id, tiers[0].id, 3);
  const smallBooking = bookTickets(store, event.id, tiers[0].id, 1);
  joinWaitlist(store, tiers[0].id, 'First in line', 3);
  joinWaitlist(store, tiers[0].id, 'Second in line', 1);

  const cancelled = cancelBooking(store, smallBooking.reference);
  assert.strictEqual(cancelled.promotedBooking, null);
  assert.strictEqual(tiers[0].sold, 3);
  assert.deepStrictEqual(
    store.waitlists.get(tiers[0].id).toArray().map((entry) => entry.attendeeName),
    ['First in line', 'Second in line']
  );
  assert.strictEqual(findBookingByReference(store, largeBooking.reference), largeBooking);
});

test('cancellation promotes the first fitting attendee and preserves booking indexes', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 2 }]
  });
  const booking = bookTickets(store, event.id, tiers[0].id, 2);
  joinWaitlist(store, tiers[0].id, 'First in line', 1);
  const result = cancelBooking(store, booking.reference);

  assert.strictEqual(result.promotedBooking.attendeeName, 'First in line');
  assert.strictEqual(result.promotedBooking.status, 'pending');
  assert.strictEqual(tiers[0].sold, 1);
  assert.strictEqual(findBookingByReference(store, result.promotedBooking.reference), result.promotedBooking);
  assert.strictEqual(store.waitlists.get(tiers[0].id).length, 0);
});

test('a waitlist remains ordered while unpublished and resumes on republication', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 2 }]
  });
  const booking = bookTickets(store, event.id, tiers[0].id, 2);
  joinWaitlist(store, tiers[0].id, 'First in line', 1);
  joinWaitlist(store, tiers[0].id, 'Second in line', 1);

  unpublishEvent(store, event.id);
  const cancellation = cancelBooking(store, booking.reference);
  assert.strictEqual(cancellation.promotedBooking, null);
  assert.strictEqual(store.waitlists.get(tiers[0].id).length, 2);
  expectDomainError('INVALID_STATE', () => bookTickets(store, event.id, tiers[0].id, 1));

  publishEvent(store, event.id);
  const activeWaitlistedBookings = Array.from(store.bookings.values())
    .filter((entry) => entry.status === 'pending')
    .map((entry) => entry.attendeeName);
  assert.deepStrictEqual(activeWaitlistedBookings, ['First in line', 'Second in line']);
  assert.strictEqual(tiers[0].sold, 2);
  assert.strictEqual(store.waitlists.get(tiers[0].id).length, 0);
});

test('new bookings cannot bypass an existing FIFO waitlist', () => {
  const store = createStore();
  const { event, tiers } = createPublishedEvent(store, {
    tiers: [{ name: 'General', priceCents: 100, capacity: 4 }]
  });
  const originalBooking = bookTickets(store, event.id, tiers[0].id, 3);
  joinWaitlist(store, tiers[0].id, 'First in line', 4);
  joinWaitlist(store, tiers[0].id, 'Second in line', 1);

  expectDomainError('SOLD_OUT', () => bookTickets(store, event.id, tiers[0].id, 1));
  assert.strictEqual(tiers[0].sold, 3);

  const firstCancellation = cancelBooking(store, originalBooking.reference);
  assert.strictEqual(firstCancellation.promotedBooking.attendeeName, 'First in line');
  assert.strictEqual(tiers[0].sold, 4);
  expectDomainError(
    'SOLD_OUT',
    () => bookTickets(store, event.id, tiers[0].id, 1)
  );

  const secondCancellation = cancelBooking(
    store,
    firstCancellation.promotedBooking.reference
  );
  assert.strictEqual(secondCancellation.promotedBooking.attendeeName, 'Second in line');
  assert.strictEqual(tiers[0].sold, 1);
});

test('cancellation rejects unknown and already-cancelled references', () => {
  const store = createStore();
  expectDomainError('NOT_FOUND', () => cancelBooking(store, 'TKT-MISSING'));

  const { event, tiers } = createPublishedEvent(store);
  const booking = bookTickets(store, event.id, tiers[0].id, 1);
  cancelBooking(store, booking.reference);
  expectDomainError('INVALID_STATE', () => cancelBooking(store, booking.reference));
});

test('inventory reports every required error code and rejects invalid stores', () => {
  const store = createStore();
  expectDomainError('INVALID_STATE', () => listEventSummaries({}));
  expectDomainError('NOT_FOUND', () => publishEvent(store, 'missing'));
  expectDomainError('VALIDATION', () => listEventSummaries(store, { publishedOnly: 1 }));
});
