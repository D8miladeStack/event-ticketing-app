
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/domain/inventory.js';
import { WaitlistQueue } from '../src/domain/waitlistQueue.js';
import { MemoryRepository } from '../src/repositories/memory.js';

test('Build 5 commits successful repository transactions', async () => {
  const repository = new MemoryRepository();

  const event = {
    id: 'event-1',
    title: 'Lagos Tech Meetup',
    status: 'draft'
  };

  await repository.withTransaction(async (store) => {
    store.events.set(event.id, event);
  });

  assert.deepStrictEqual(await repository.getEvent('event-1'), event);
});

test('Build 5 rolls back changes across every repository collection', async () => {
  const store = createStore();
  const repository = new MemoryRepository({ store });

  const event = {
    id: 'event-1',
    title: 'Original title',
    tierIds: ['tier-1']
  };

  const tier = {
    id: 'tier-1',
    eventId: 'event-1',
    capacity: 10,
    sold: 2
  };

  const booking = {
    id: 'booking-1',
    reference: 'BOOK-001',
    eventId: 'event-1',
    tierId: 'tier-1',
    quantity: 2,
    status: 'pending'
  };

  const waitlist = new WaitlistQueue([
    { userId: 'attendee-1', quantity: 2 },
    { userId: 'attendee-2', quantity: 1 }
  ]);

  store.events.set(event.id, event);
  store.tiers.set(tier.id, tier);
  store.bookings.set(booking.id, booking);
  store.bookingsByReference.set(booking.reference, booking.id);
  store.waitlists.set(tier.id, waitlist);

  await assert.rejects(
    repository.withTransaction(async (transactionStore) => {
      transactionStore.events.get('event-1').title = 'Changed title';
      transactionStore.tiers.get('tier-1').sold = 9;

      transactionStore.bookings.get('booking-1').status = 'cancelled';
      transactionStore.bookings.delete('booking-1');
      transactionStore.bookingsByReference.delete('BOOK-001');

      transactionStore.waitlists.get('tier-1').dequeue();
      transactionStore.waitlists.get('tier-1').enqueue({
        userId: 'attendee-3',
        quantity: 1
      });

      transactionStore.events.set('event-2', {
        id: 'event-2',
        title: 'Temporary event'
      });

      throw new Error('Simulated transaction failure');
    }),
    /Simulated transaction failure/
  );

  // The original Maps retain their identities.
  assert.strictEqual(repository.store, store);
  assert.strictEqual(repository.store.events, store.events);
  assert.strictEqual(repository.store.tiers, store.tiers);
  assert.strictEqual(repository.store.bookings, store.bookings);
  assert.strictEqual(
    repository.store.bookingsByReference,
    store.bookingsByReference
  );
  assert.strictEqual(repository.store.waitlists, store.waitlists);

  // Event and nested data are restored.
  assert.strictEqual(
    (await repository.getEvent('event-1')).title,
    'Original title'
  );
  assert.strictEqual(await repository.getEvent('event-2'), null);

  // Inventory is restored.
  assert.strictEqual((await repository.getTier('tier-1')).sold, 2);

  // Booking records and reference indexes are restored.
  const restoredBooking = await repository.getBooking('booking-1');
  assert.strictEqual(restoredBooking.status, 'pending');

  const bookingByReference =
    await repository.getBookingByReference('BOOK-001');

  assert.strictEqual(bookingByReference.id, 'booking-1');

  // Waitlist order and queue behaviour are restored.
  const restoredQueue = store.waitlists.get('tier-1');

  assert.ok(restoredQueue instanceof WaitlistQueue);
  assert.deepStrictEqual(
    restoredQueue.toArray().map((item) => item.userId),
    ['attendee-1', 'attendee-2']
  );

  assert.strictEqual(restoredQueue.dequeue().userId, 'attendee-1');
  assert.strictEqual(restoredQueue.peek().userId, 'attendee-2');
});

test('Build 5 preserves nested object changes only when a transaction commits', async () => {
  const repository = new MemoryRepository();

  await repository.saveEvent({
    id: 'event-1',
    details: {
      venue: 'Original venue'
    }
  });

  await repository.withTransaction(async (store) => {
    store.events.get('event-1').details.venue = 'Updated venue';
  });

  const savedEvent = await repository.getEvent('event-1');

  assert.strictEqual(savedEvent.details.venue, 'Updated venue');
});

test('Build 5 executes concurrent repository transactions sequentially', async () => {
  const repository = new MemoryRepository();
  const executionOrder = [];

  let releaseFirstTransaction;

  const firstTransactionGate = new Promise((resolve) => {
    releaseFirstTransaction = resolve;
  });

  let signalFirstStarted;
  const firstStarted = new Promise((resolve) => {
    signalFirstStarted = resolve;
  });

  let signalSecondStarted;
  const secondStarted = new Promise((resolve) => {
    signalSecondStarted = resolve;
  });

  const firstTransaction = repository.withTransaction(async () => {
    executionOrder.push('first started');
    signalFirstStarted();

    await firstTransactionGate;

    executionOrder.push('first finished');
  });

  await firstStarted;

  const secondTransaction = repository.withTransaction(async () => {
    executionOrder.push('second started');
    signalSecondStarted();
  });

  // Give the second transaction an opportunity to start.
  await Promise.resolve();

  assert.deepStrictEqual(executionOrder, ['first started']);

  releaseFirstTransaction();

  await Promise.all([
    firstTransaction,
    secondTransaction,
    secondStarted
  ]);

  assert.deepStrictEqual(executionOrder, [
    'first started',
    'first finished',
    'second started'
  ]);
});

test('Build 5 rejects invalid transaction callbacks', async () => {
  const repository = new MemoryRepository();

  await assert.rejects(
    repository.withTransaction(null),
    {
      name: 'TypeError',
      message: 'Transaction callback must be a function'
    }
  );
});
