import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bookTickets,
  cancelBooking,
  joinWaitlist
} from '../src/domain/inventory.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { BookingService } from '../src/services/bookingService.js';
import { EventService } from '../src/services/eventService.js';

async function createPublishedEvent(repository) {
  const eventService = new EventService({ repository });
  const event = await eventService.createEvent('organizer-1', {
    title: 'Lagos Tech Meetup',
    city: 'Lagos',
    venue: 'Civic Centre',
    startsAt: '2027-01-01'
  });
  const tier = await eventService.addTicketTier(
    'organizer-1',
    event.id,
    { name: 'General', priceCents: 500, capacity: 1 }
  );
  await eventService.publishEvent('organizer-1', event.id);
  return { eventService, event, tier };
}

test('Build 5 rolls back nested object mutations and restores replaced Maps', async () => {
  const repository = new MemoryRepository();
  const events = repository.store.events;
  await repository.saveEvent({
    id: 'event-1',
    details: { venue: 'Original venue' }
  });

  await assert.rejects(
    repository.withTransaction((store) => {
      store.events.get('event-1').details.venue = 'Changed venue';
      store.events = new Map([['event-2', { id: 'event-2' }]]);
      throw new Error('rollback nested mutation');
    }),
    /rollback nested mutation/
  );

  assert.strictEqual(repository.store.events, events);
  assert.strictEqual(
    (await repository.getEvent('event-1')).details.venue,
    'Original venue'
  );
  assert.strictEqual(await repository.getEvent('event-2'), null);
});

test('Build 5 releases the transaction lock after a callback fails', async () => {
  const repository = new MemoryRepository();

  await assert.rejects(
    repository.withTransaction(() => {
      throw new Error('transaction failed');
    }),
    /transaction failed/
  );

  let nextTransactionRan = false;
  await repository.withTransaction(() => {
    nextTransactionRan = true;
  });
  assert.strictEqual(nextTransactionRan, true);
});

test('Build 5 rolls back event creation and ticket-tier relationships on save failure', async () => {
  const repository = new MemoryRepository();
  const eventService = new EventService({ repository });
  const saveEvent = repository.saveEvent.bind(repository);

  repository.saveEvent = async () => {
    throw new Error('event save failed');
  };
  await assert.rejects(
    eventService.createEvent('organizer-1', {
      title: 'Event',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-01-01'
    }),
    /event save failed/
  );
  assert.strictEqual(repository.store.events.size, 0);

  repository.saveEvent = saveEvent;
  const event = await eventService.createEvent('organizer-1', {
    title: 'Event',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: '2027-01-01'
  });
  repository.saveTier = async () => {
    throw new Error('tier save failed');
  };

  await assert.rejects(
    eventService.addTicketTier('organizer-1', event.id, {
      name: 'General',
      priceCents: 500,
      capacity: 10
    }),
    /tier save failed/
  );
  assert.deepStrictEqual(repository.store.events.get(event.id).tierIds, []);
  assert.strictEqual(repository.store.tiers.size, 0);
});

test('Build 5 rolls back publication promotions when saving the event fails', async () => {
  const repository = new MemoryRepository();
  const { eventService, event, tier } = await createPublishedEvent(repository);
  const store = repository.store;
  const booking = bookTickets(store, event.id, tier.id, 1);
  joinWaitlist(store, tier.id, 'First in line', 1);
  await eventService.unpublishEvent('organizer-1', event.id);
  cancelBooking(store, booking.reference);

  repository.saveEvent = async () => {
    throw new Error('publish save failed');
  };
  await assert.rejects(
    eventService.publishEvent('organizer-1', event.id),
    /publish save failed/
  );

  assert.strictEqual(store.events.get(event.id).status, 'draft');
  assert.strictEqual(store.tiers.get(tier.id).sold, 0);
  assert.strictEqual(store.bookings.size, 1);
  assert.deepStrictEqual(
    store.waitlists.get(tier.id).toArray().map((entry) => entry.attendeeName),
    ['First in line']
  );
});

test('Build 5 rolls back cancellation, promoted bookings, and FIFO queue on save failure', async () => {
  const repository = new MemoryRepository();
  const { event, tier } = await createPublishedEvent(repository);
  const bookingService = new BookingService({
    repository,
    paymentGateway: { charge: async () => ({ success: true }) }
  });
  const booking = await bookingService.createBooking('attendee-1', {
    tierId: tier.id,
    quantity: 1
  });
  joinWaitlist(repository.store, tier.id, 'First in line', 1);

  const saveBooking = repository.saveBooking.bind(repository);
  let saveCount = 0;
  repository.saveBooking = async (value) => {
    saveCount++;
    if (saveCount === 2) {
      throw new Error('promoted booking save failed');
    }
    return saveBooking(value);
  };

  await assert.rejects(
    bookingService.cancelBooking('attendee-1', booking.reference),
    /promoted booking save failed/
  );

  assert.strictEqual(
    (await repository.getBookingByReference(booking.reference)).status,
    'pending'
  );
  assert.strictEqual(repository.store.tiers.get(tier.id).sold, 1);
  assert.strictEqual(repository.store.bookings.size, 1);
  assert.deepStrictEqual(
    repository.store.waitlists.get(tier.id).toArray().map((entry) => entry.attendeeName),
    ['First in line']
  );
  assert.strictEqual(repository.store.events.get(event.id).status, 'published');
});

test('Build 5 does not hold a repository transaction while charging payment', async () => {
  const repository = new MemoryRepository();
  const { tier } = await createPublishedEvent(repository);
  let signalChargeStarted;
  let releaseCharge;
  const chargeStarted = new Promise((resolve) => {
    signalChargeStarted = resolve;
  });
  const chargeGate = new Promise((resolve) => {
    releaseCharge = resolve;
  });
  const bookingService = new BookingService({
    repository,
    paymentGateway: {
      async charge() {
        signalChargeStarted();
        await chargeGate;
        return { success: true };
      }
    }
  });
  const booking = await bookingService.createBooking('attendee-1', {
    tierId: tier.id,
    quantity: 1
  });

  const payment = bookingService.payBooking(
    'attendee-1',
    booking.reference,
    'token'
  );
  await chargeStarted;

  let transactionRan = false;
  await repository.withTransaction(async () => {
    transactionRan = true;
  });
  assert.strictEqual(transactionRan, true);

  releaseCharge();
  assert.strictEqual(
    (await payment).status,
    'paid'
  );
});
