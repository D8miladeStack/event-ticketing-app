import {
  addTicketTier,
  bookTickets,
  cancelBooking,
  createEvent,
  createStore,
  joinWaitlist,
  publishEvent
} from '../src/domain/inventory.js';

const store = createStore();
const event = createEvent(store, {
  title: 'Build 1 Domain Demo',
  city: 'Lagos',
  venue: 'Community Hall',
  date: '2026-12-05'
});
const tier = addTicketTier(store, event.id, {
  name: 'General',
  priceCents: 500_000,
  capacity: 3
});
publishEvent(store, event.id);

const booking = bookTickets(store, event.id, tier.id, 3);
joinWaitlist(store, tier.id, 'First in line', 2);
joinWaitlist(store, tier.id, 'Second in line', 1);
const result = cancelBooking(store, booking.reference);

console.log(`Event: ${event.title}`);
console.log(`Cancelled booking: ${booking.reference}`);
console.log(`Next attendee promoted: ${result.promotedBooking?.attendeeName ?? 'none'}`);
console.log(`Available seats: ${tier.capacity - tier.sold}`);
