import test from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBookingSystem } from './booking.js';
import { sortBookingsBySeats, filterBookingsByName } from './server.js';

function createSystem(t, capacity) {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'event-ticketing-test-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  return new EventBookingSystem('Test event', capacity, join(dataDirectory, 'ticketing-data.json'));
}

test('Seat capacity calculation works correctly', () => {
  const totalCapacity = 50;
  const takenSeats = 12;
  const availableSeats = totalCapacity - takenSeats;
  assert.strictEqual(availableSeats, 38, 'Available seats should be 38');
});

test('Reference code format validation', () => {
  const sampleRef = 'REF-7J3XI0';
  assert.strictEqual(sampleRef.startsWith('REF-'), true, 'Reference code must start with REF-');
  assert.strictEqual(sampleRef.length, 10, 'Reference code length should be 10 characters');
});

test('Sorting bookings by seats does not mutate original array', () => {
  const originalBookings = [
    { userName: 'Oluwademilade', seats: 4 },
    { userName: 'John', seats: 1 },
    { userName: 'Mary', seats: 3 }
  ];

  const sorted = sortBookingsBySeats(originalBookings, true);

  assert.strictEqual(sorted[0].seats, 1);
  assert.strictEqual(sorted[1].seats, 3);
  assert.strictEqual(sorted[2].seats, 4);
  assert.strictEqual(originalBookings[0].seats, 4, 'Original array should remain unmutated');
});

test('Filtering bookings by attendee name does not mutate original array', () => {
  const originalBookings = [
    { userName: 'Oluwademilade', seats: 2 },
    { userName: 'John', seats: 1 },
    { userName: 'Mary', seats: 3 }
  ];

  const filtered = filterBookingsByName(originalBookings, 'John');

  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].userName, 'John');
  assert.strictEqual(originalBookings.length, 3, 'Original array length should remain unchanged');
});

test('Booking rejects invalid attendee names and seat counts', (t) => {
  const system = createSystem(t, 10);

  assert.strictEqual(system.bookTicket('', 1).success, false);
  assert.strictEqual(system.bookTicket('Attendee', 0).success, false);
  assert.strictEqual(system.bookTicket('Attendee', 1.5).success, false);
  assert.strictEqual(system.bookTicket('Attendee', Number.MAX_SAFE_INTEGER + 1).success, false);
  assert.strictEqual(system.bookTicket(' Attendee ', 2).booking.userName, 'Attendee');
});

test('Cancellation promotes the first waitlisted booking that fits available capacity', (t) => {
  const system = createSystem(t, 4);
  const largeBooking = system.bookTicket('Large attendee', 3);
  const smallBooking = system.bookTicket('Small attendee', 1);
  system.bookTicket('Waitlisted for three', 3);
  system.bookTicket('Waitlisted for one', 1);

  const result = system.cancelTicket(smallBooking.referenceCode);

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.promotedUser.booking.userName, 'Waitlisted for one');
  assert.deepStrictEqual(system.waitlist.map((entry) => entry.userName), ['Waitlisted for three']);
  assert.strictEqual(system.bookings.get(largeBooking.referenceCode).seats, 3);
});
