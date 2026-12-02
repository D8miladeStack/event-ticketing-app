import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createFixedClock } from '../src/lib/clock.js';
import { MemoryRepository } from '../src/repositories/memory.js';
import { EventService } from '../src/services/eventService.js';
import { BookingService } from '../src/services/bookingService.js';
import { WaitlistService } from '../src/services/waitlistService.js';
import { SeatService } from '../src/services/seatService.js';
import { MaintenanceJob } from '../src/jobs/maintenance.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { OperationLock } from '../src/lib/operationLock.js';
import { joinWaitlist } from '../src/domain/inventory.js';

async function fixture({
  clock = createFixedClock('2027-01-01T00:00:00Z'),
  capacity = 1,
  holdMs = 15 * 60 * 1000,
  offerDurationMs = 60_000,
  repository = new MemoryRepository(),
  paymentGateway = createMockPaymentGateway(),
  operationLock,
  logger = console.error
} = {}) {
  const eventService = new EventService({ repository });
  const seatService = new SeatService({
    repository,
    clock,
    offerDurationMs,
    bookingHoldMs: holdMs,
    logger
  });
  const bookingService = new BookingService({
    repository,
    paymentGateway,
    clock,
    seatService,
    holdMs,
    operationLock
  });
  const waitlistService = new WaitlistService({ repository, clock });
  const event = await eventService.createEvent('organizer-1', {
    title: 'Future Event',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: '2027-01-10T00:00:00Z'
  });
  const tier = await eventService.addTicketTier('organizer-1', event.id, {
    name: 'General',
    priceCents: 1000,
    capacity
  });
  await eventService.publishEvent('organizer-1', event.id);
  return {
    repository,
    event,
    tier,
    clock,
    seatService,
    bookingService,
    waitlistService,
    paymentGateway
  };
}

test('refund policy boundaries and validation', () => {
  const startsAt = '2027-01-10T00:00:00Z';
  assert.deepStrictEqual(calculateRefund({ amountCents: 1001, startsAt, now: '2027-01-03T00:00:00Z' }), {
    refundCents: 1001,
    refundPercent: 100,
    amountCents: 1001
  });
  assert.equal(calculateRefund({ amountCents: 1001, startsAt, now: '2027-01-03T01:00:00Z' }).refundCents, 500);
  assert.equal(calculateRefund({ amountCents: 1001, startsAt, now: '2027-01-08T00:00:00Z' }).refundCents, 500);
  assert.equal(calculateRefund({ amountCents: 1001, startsAt, now: '2027-01-08T01:00:00Z' }).refundCents, 0);
  assert.throws(() => calculateRefund({ amountCents: 100, startsAt, now: startsAt }), (error) =>
    error.code === 'EVENT_STARTED');
  assert.throws(() => calculateRefund({ amountCents: -1, startsAt, now: '2027-01-01T00:00:00Z' }), (error) =>
    error.code === 'VALIDATION');
});

test('paid cancellation refunds, releases seats once, and concurrent cancellation is safe', async () => {
  const f = await fixture();
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  const results = await Promise.allSettled([
    f.bookingService.cancelBooking('attendee-1', booking.reference),
    f.bookingService.cancelBooking('attendee-1', booking.reference)
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  const stored = await f.repository.getBookingByReference(booking.reference);
  assert.equal(stored.status, 'refunded');
  assert.equal(stored.seatsReleased, true);
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 0);
});

test('expired pending payment and maintenance expiry release seats', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const f = await fixture({ clock });
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  clock.advance(16 * 60 * 1000);
  await assert.rejects(
    f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success'),
    (error) => error.code === 'BOOKING_EXPIRED'
  );
  const maintenance = new MaintenanceJob({ repository: f.repository, seatService: f.seatService, clock });
  await maintenance.run();
  assert.equal((await f.repository.getBookingByReference(booking.reference)).status, 'cancelled');
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 0);
});

test('waitlist FIFO registration and timed offers preserve order', async () => {
  const f = await fixture();
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });

  const first = await f.waitlistService.join('attendee-a', { tierId: f.tier.id, quantity: 1 });
  assert.equal(first.position, 1);
  await assert.rejects(
    f.waitlistService.join('attendee-a', { tierId: f.tier.id, quantity: 1 }),
    (error) => error.code === 'ALREADY_ON_WAITLIST'
  );
  await f.waitlistService.join('attendee-b', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  const offers = await f.seatService.listActiveOffersForUser('attendee-a');
  assert.equal(offers.length, 1);
  await assert.rejects(
    f.waitlistService.join('attendee-a', { tierId: f.tier.id }),
    (error) => error.code === 'ALREADY_ON_WAITLIST'
  );
  f.clock.advance(61_000);
  await f.seatService.expireOffers();
  const nextOffers = await f.seatService.listActiveOffersForUser('attendee-b');
  assert.equal(nextOffers.length, 1);
});

test('wrong attendee, repeated acceptance, and concurrency cannot accept the same offer', async () => {
  const f = await fixture();
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  await f.waitlistService.join('attendee-a', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  await f.seatService.processReleasedCapacity(f.tier.id);
  const offers = await f.seatService.listActiveOffersForUser('attendee-a');
  assert.equal(offers.length, 1);
  await assert.rejects(
    f.seatService.accept('attendee-b', offers[0].id),
    (error) => error.code === 'FORBIDDEN'
  );
  const accepted = await Promise.allSettled([
    f.seatService.accept('attendee-a', offers[0].id),
    f.seatService.accept('attendee-a', offers[0].id)
  ]);
  assert.equal(accepted.filter((result) => result.status === 'fulfilled').length, 1);
  const acceptedBooking = accepted.find((result) => result.status === 'fulfilled').value.booking;
  assert.equal(acceptedBooking.status, 'pending');
  assert.equal((await f.repository.getBookingByReference(acceptedBooking.reference)).status, 'pending');
  await assert.rejects(
    f.seatService.accept('attendee-a', offers[0].id),
    (error) => error.code === 'INVALID_STATE'
  );
});

test('waitlist quantity defaults to one and exact hold deadlines expire once', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const f = await fixture({ clock, capacity: 1 });
  await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  await f.waitlistService.join('attendee-a', { tierId: f.tier.id });
  const queue = f.repository.store.waitlists.get(f.tier.id);
  assert.equal(queue.peek().quantity, 1);

  clock.advance(15 * 60 * 1000);
  const maintenance = new MaintenanceJob({
    repository: f.repository,
    seatService: f.seatService,
    clock,
    holdMs: 15 * 60 * 1000
  });
  const first = await maintenance.run();
  const second = await maintenance.run();
  assert.equal(first.expiredCount, 1);
  assert.equal(second.expiredCount, 0);
});

test('refund gateway failure leaves paid status and inventory unchanged, then supports retry', async () => {
  const f = await fixture();
  f.paymentGateway.failNextRefund();
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  await assert.rejects(
    f.bookingService.cancelBooking('attendee-1', booking.reference),
    (error) => error.code === 'PAYMENT_GATEWAY_ERROR'
  );
  const stored = await f.repository.getBookingByReference(booking.reference);
  assert.equal(stored.status, 'paid');
  assert.equal(stored.seatsReleased, undefined);
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 1);
  assert.deepStrictEqual(await f.bookingService.cancelBooking('attendee-1', booking.reference), {
    booking: {
      id: stored.id,
      reference: booking.reference,
      eventId: f.event.id,
      tierId: f.tier.id,
      quantity: 1,
      amountCents: 1000,
      status: 'refunded',
      createdAt: stored.createdAt
    },
    refund: {
      amountCents: 1000,
      refundCents: 1000,
      refundPercent: 100,
      status: 'completed'
    }
  });
});

test('refund retry uses one idempotent refund attempt', async () => {
  let calls = 0;
  const f = await fixture();
  f.bookingService.paymentGateway.refund = async (_key, _amount) => {
    calls++;
    return { success: true, refundId: 'refund-same' };
  };
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  await assert.rejects(
    f.bookingService.cancelBooking('attendee-1', booking.reference),
    (error) => error.code === 'INVALID_TRANSITION'
  );
  assert.equal(calls, 1);
});

test('multiple released seats create separate FIFO waitlist offers', async () => {
  const f = await fixture({ capacity: 3 });
  const firstBooking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 3 });
  await f.waitlistService.join('attendee-a', { tierId: f.tier.id, quantity: 1 });
  await f.waitlistService.join('attendee-b', { tierId: f.tier.id, quantity: 1 });
  await f.bookingService.cancelBooking('attendee-1', firstBooking.reference);
  const offers = Array.from(f.repository.store.offers.values())
    .filter((offer) => offer.status === 'active');
  assert.deepStrictEqual(offers.map((offer) => offer.userId), ['attendee-a', 'attendee-b']);
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 2);
});

test('paid refund releases capacity to the timed waitlist', async () => {
  const f = await fixture();
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  await f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  await f.waitlistService.join('attendee-waiting', { tierId: f.tier.id });

  await f.bookingService.cancelBooking('attendee-1', booking.reference);

  const offer = Array.from(f.repository.store.offers.values())
    .find((entry) => entry.userId === 'attendee-waiting');
  assert.equal(offer.status, 'active');
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 1);
});

test('concurrent maintenance and cancellation cannot release the same booking twice', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const f = await fixture({ clock });
  const booking = await f.bookingService.createBooking('attendee-1', { tierId: f.tier.id, quantity: 1 });
  clock.advance(16 * 60 * 1000);
  const maintenance = new MaintenanceJob({ repository: f.repository, seatService: f.seatService, clock });
  const results = await Promise.allSettled([
    maintenance.run(),
    f.bookingService.cancelBooking('attendee-1', booking.reference)
  ]);
  const stored = await f.repository.getBookingByReference(booking.reference);
  assert.equal(stored.seatsReleased, true);
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 0);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length >= 1, true);
});

test('expired offer acceptance commits expiry and immediately promotes the next attendee', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const f = await fixture({ clock, offerDurationMs: 1_000 });
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  await f.waitlistService.join('attendee-a', { tierId: f.tier.id });
  await f.waitlistService.join('attendee-b', { tierId: f.tier.id });
  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  const [firstOffer] = await f.seatService.listActiveOffersForUser('attendee-a');

  clock.advance(1_000);
  await assert.rejects(
    f.seatService.accept('attendee-a', firstOffer.id),
    (error) => error.code === 'OFFER_EXPIRED'
  );
  assert.equal(f.repository.store.offers.get(firstOffer.id).status, 'expired');
  assert.equal(f.repository.store.offers.get(firstOffer.id).reservationReleased, true);
  assert.equal((await f.seatService.listActiveOffersForUser('attendee-b')).length, 1);
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 1);
});

test('configured booking hold uses one injected-clock reading', async () => {
  const baseTime = Date.parse('2027-01-01T00:00:00Z');
  let clockReads = 0;
  const clock = { now: () => baseTime + clockReads++ };
  const holdMs = 321_000;
  const f = await fixture({ clock, holdMs });
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  const stored = await f.repository.getBookingByReference(booking.reference);
  assert.equal(clockReads, 1);
  assert.equal(Date.parse(stored.holdExpiresAt) - Date.parse(stored.createdAt), holdMs);
  assert.equal(stored.holdExpiresAtMs - Date.parse(stored.createdAt), holdMs);
});

test('maintenance continues expiring bookings after one invalid inventory record', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const errors = [];
  const f = await fixture({ clock });
  const eventService = new EventService({ repository: f.repository });
  const secondEvent = await eventService.createEvent('organizer-1', {
    title: 'Second Event',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: '2027-01-11T00:00:00Z'
  });
  const secondTier = await eventService.addTicketTier('organizer-1', secondEvent.id, {
    name: 'Balcony',
    priceCents: 1500,
    capacity: 1
  });
  await eventService.publishEvent('organizer-1', secondEvent.id);
  const badBooking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  const goodBooking = await f.bookingService.createBooking('attendee-2', {
    tierId: secondTier.id,
    quantity: 1
  });
  f.repository.store.tiers.get(f.tier.id).sold = 0;
  clock.advance(15 * 60 * 1000);
  const maintenance = new MaintenanceJob({
    repository: f.repository,
    seatService: f.seatService,
    clock,
    logger: (message) => errors.push(message)
  });

  const result = await maintenance.run();
  assert.equal(result.expiredCount, 1);
  assert.equal((await f.repository.getBookingByReference(badBooking.reference)).status, 'pending');
  assert.equal((await f.repository.getBookingByReference(goodBooking.reference)).status, 'cancelled');
  assert.equal(errors.length, 1);
});

test('one invalid offer does not roll back expiry of another offer', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const errors = [];
  const f = await fixture({ clock, offerDurationMs: 100, logger: (message) => errors.push(message) });
  const eventService = new EventService({ repository: f.repository });
  const secondEvent = await eventService.createEvent('organizer-1', {
    title: 'Second Event',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: '2027-01-11T00:00:00Z'
  });
  const secondTier = await eventService.addTicketTier('organizer-1', secondEvent.id, {
    name: 'Balcony',
    priceCents: 1500,
    capacity: 1
  });
  await eventService.publishEvent('organizer-1', secondEvent.id);
  const firstBooking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  const secondBooking = await f.bookingService.createBooking('attendee-2', {
    tierId: secondTier.id,
    quantity: 1
  });
  await f.waitlistService.join('attendee-a', { tierId: f.tier.id });
  await f.waitlistService.join('attendee-b', { tierId: secondTier.id });
  await f.bookingService.cancelBooking('attendee-1', firstBooking.reference);
  await f.bookingService.cancelBooking('attendee-2', secondBooking.reference);
  const firstOffer = Array.from(f.repository.store.offers.values())
    .find((offer) => offer.userId === 'attendee-a');
  const secondOffer = Array.from(f.repository.store.offers.values())
    .find((offer) => offer.userId === 'attendee-b');
  f.repository.store.tiers.get(f.tier.id).sold = 0;
  clock.advance(100);

  const expiredIds = await f.seatService.expireOffers();
  assert.deepStrictEqual(expiredIds, [secondOffer.id]);
  assert.equal(f.repository.store.offers.get(firstOffer.id).status, 'active');
  assert.equal(f.repository.store.offers.get(secondOffer.id).status, 'expired');
  assert.equal(errors.length, 1);
});

test('legacy and authenticated FIFO waitlist entries remain distinct during promotion', async () => {
  const f = await fixture({ capacity: 3 });
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 3
  });
  await f.repository.withTransaction(async (store) => {
    joinWaitlist(store, f.tier.id, 'Legacy attendee', 1);
  });
  await f.waitlistService.join('attendee-modern', { tierId: f.tier.id });

  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  const offer = Array.from(f.repository.store.offers.values())
    .find((entry) => entry.status === 'active');
  const promotedLegacy = (await f.repository.listBookings())
    .find((entry) => entry.attendeeName === 'Legacy attendee');

  assert.equal(promotedLegacy.quantity, 1);
  assert.equal(promotedLegacy.userId, undefined);
  assert.equal(offer.userId, 'attendee-modern');
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 2);
});

test('refund gateway idempotency key binds one amount and returns a stable result', async () => {
  const gateway = createMockPaymentGateway();
  const first = await gateway.refund('refund:booking-1', 750);
  const retry = await gateway.refund('refund:booking-1', 750);
  assert.deepStrictEqual(retry, first);
  await assert.rejects(
    gateway.refund('refund:booking-1', 500),
    (error) => error.code === 'PAYMENT_GATEWAY_ERROR'
  );
});

test('completed gateway refund can be safely retried after local save failure', async () => {
  let refundCalls = 0;
  const paymentGateway = createMockPaymentGateway();
  const refund = paymentGateway.refund.bind(paymentGateway);
  paymentGateway.refund = async (...args) => {
    refundCalls++;
    return refund(...args);
  };
  const f = await fixture({ paymentGateway });
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  await f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  const saveBooking = f.repository.saveBooking.bind(f.repository);
  let failRefundedSave = true;
  f.repository.saveBooking = async (value) => {
    if (value.status === 'refunded' && failRefundedSave) {
      failRefundedSave = false;
      throw new Error('simulated local persistence failure');
    }
    return saveBooking(value);
  };

  await assert.rejects(
    f.bookingService.cancelBooking('attendee-1', booking.reference),
    /simulated local persistence failure/
  );
  assert.equal(f.repository.store.refundAttempts.values().next().value.status, 'completed');
  await f.bookingService.cancelBooking('attendee-1', booking.reference);
  assert.equal((await f.repository.getBookingByReference(booking.reference)).status, 'refunded');
  assert.equal(refundCalls, 1);
});

test('payment and maintenance share the booking operation lock', async () => {
  const clock = createFixedClock('2027-01-01T00:00:00Z');
  const operationLock = new OperationLock();
  let signalChargeStarted;
  let finishCharge;
  const chargeStarted = new Promise((resolve) => {
    signalChargeStarted = resolve;
  });
  const chargeGate = new Promise((resolve) => {
    finishCharge = resolve;
  });
  const paymentGateway = createMockPaymentGateway();
  paymentGateway.charge = async () => {
    signalChargeStarted();
    await chargeGate;
    return { success: true };
  };
  const f = await fixture({ clock, operationLock, paymentGateway });
  const booking = await f.bookingService.createBooking('attendee-1', {
    tierId: f.tier.id,
    quantity: 1
  });
  const maintenance = new MaintenanceJob({
    repository: f.repository,
    seatService: f.seatService,
    clock,
    operationLock
  });
  const payment = f.bookingService.payBooking('attendee-1', booking.reference, 'tok_success');
  await chargeStarted;
  clock.advance(15 * 60 * 1000);
  const maintenanceRun = maintenance.run();
  finishCharge();
  await payment;
  const maintenanceResult = await maintenanceRun;

  assert.equal(maintenanceResult.expiredCount, 0);
  assert.equal((await f.repository.getBookingByReference(booking.reference)).status, 'paid');
  assert.equal((await f.repository.getTier(f.tier.id)).sold, 1);
});
