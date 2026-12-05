import { DomainError, validationError } from './errors.js';
import { parseIsoDate } from './dates.js';
import { newId, newReference } from './ids.js';
import { WaitlistQueue } from './waitlistQueue.js';

const MAX_TICKETS_PER_BOOKING = 10;

export function createStore() {
  return {
    events: new Map(),
    tiers: new Map(),
    bookings: new Map(),
    bookingsByReference: new Map(),
    waitlists: new Map(),
    offers: new Map(),
    refundAttempts: new Map()
  };
}

function assertStore(store) {
  if (
    store === null ||
    typeof store !== 'object' ||
    !(store.events instanceof Map) ||
    !(store.tiers instanceof Map) ||
    !(store.bookings instanceof Map) ||
    !(store.bookingsByReference instanceof Map) ||
    !(store.waitlists instanceof Map) ||
    !(store.offers instanceof Map) ||
    !(store.refundAttempts instanceof Map)
  ) {
    throw new DomainError('INVALID_STATE', 'The inventory store is invalid.');
  }
}

function requiredText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw validationError(`${label} is required.`);
  }
  return value.trim();
}

function requireEvent(store, eventId) {
  const event = store.events.get(eventId);
  if (!event) {
    throw new DomainError('NOT_FOUND', 'Event not found.');
  }
  return event;
}

function requireTier(store, tierId) {
  const tier = store.tiers.get(tierId);
  if (!tier) {
    throw new DomainError('NOT_FOUND', 'Ticket tier not found.');
  }
  return tier;
}

function validateQuantity(quantity) {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_TICKETS_PER_BOOKING
  ) {
    throw validationError(
      `Ticket quantity must be a whole number from 1 to ${MAX_TICKETS_PER_BOOKING}.`
    );
  }
}

function tierAvailability(tier) {
  return tier.capacity - tier.sold;
}

function validateBookingAmount(tier, quantity) {
  if (!Number.isSafeInteger(tier.priceCents * quantity)) {
    throw validationError('Booking total exceeds the supported whole-cent range.');
  }
}

export const DEFAULT_HOLD_MS = 15 * 60 * 1000;

export function bookingHoldDeadline(booking, holdMs = DEFAULT_HOLD_MS) {
  if (Number.isSafeInteger(booking.holdExpiresAtMs)) {
    return booking.holdExpiresAtMs;
  }
  const storedDeadline = Date.parse(booking.holdExpiresAt);
  if (Number.isFinite(storedDeadline)) return storedDeadline;
  const createdAt = Date.parse(booking.createdAt);
  const fallbackDeadline = createdAt + holdMs;
  return Number.isSafeInteger(fallbackDeadline) ? fallbackDeadline : Number.NaN;
}

function makeBooking(
  store,
  event,
  tier,
  quantity,
  attendeeName = null,
  nowMs = Date.now(),
  holdMs = DEFAULT_HOLD_MS,
  reserveInventory = true
) {
  const holdExpiresAtMs = nowMs + holdMs;
  if (
    !Number.isSafeInteger(nowMs) ||
    !Number.isSafeInteger(holdMs) ||
    holdMs < 0 ||
    !Number.isSafeInteger(holdExpiresAtMs)
  ) {
    throw validationError('Booking hold time is invalid.');
  }
  validateBookingAmount(tier, quantity);
  const amountCents = tier.priceCents * quantity;

  let reference;
  do {
    reference = newReference();
  } while (store.bookingsByReference.has(reference));

  const now = nowMs;
  const booking = {
    id: newId(store.bookings),
    reference,
    eventId: event.id,
    tierId: tier.id,
    quantity,
    amountCents,
    status: 'pending',
    attendeeName,
    createdAt: new Date(now).toISOString(),
    holdExpiresAt: new Date(holdExpiresAtMs).toISOString(),
    holdExpiresAtMs
  };
  store.bookings.set(booking.id, booking);
  store.bookingsByReference.set(booking.reference, booking.id);
  if (reserveInventory) tier.sold += quantity;
  return booking;
}

export function promoteAvailableWaitlist(
  store,
  event,
  tier,
  { nowMs = Date.now(), holdMs = DEFAULT_HOLD_MS } = {}
) {
  const queue = store.waitlists.get(tier.id);
  const promotedBookings = [];
  let next = queue?.peek();

  while (
    next !== null &&
    next !== undefined &&
    !next.userId &&
    next.quantity <= tierAvailability(tier)
  ) {
    const promoted = queue.dequeue();
    promotedBookings.push(
      makeBooking(
        store,
        event,
        tier,
        promoted.quantity,
        promoted.attendeeName,
        nowMs,
        holdMs
      )
    );
    next = queue.peek();
  }
  return promotedBookings;
}

export function createEvent(store, input = {}) {
  assertStore(store);
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError('Event details must be an object.');
  }
  const { title, city, venue, date } = input;
  const eventTitle = requiredText(title, 'Title');
  const eventCity = requiredText(city, 'City');
  const eventVenue = requiredText(venue, 'Venue');
  const category = typeof input.category === 'string' && input.category.trim()
    ? input.category.trim()
    : 'Community';
  const description = typeof input.description === 'string' && input.description.trim()
    ? input.description.trim()
    : 'Join your community for a memorable local event.';
  if (category.length > 60) {
    throw validationError('Event category must be 60 characters or fewer.');
  }
  if (description.length > 500) {
    throw validationError('Event description must be 500 characters or fewer.');
  }
  parseIsoDate(date, 'Event date');

  const event = {
    id: newId(store.events),
    title: eventTitle,
    category,
    description,
    city: eventCity,
    venue: eventVenue,
    date,
    status: 'draft',
    tierIds: []
  };
  store.events.set(event.id, event);
  return event;
}

export function addTicketTier(store, eventId, input = {}) {
  assertStore(store);
  const event = requireEvent(store, eventId);
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError('Ticket tier details must be an object.');
  }
  const { name, priceCents, capacity } = input;
  const tierName = requiredText(name, 'Tier name');

  if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
    throw validationError('Ticket price must be a whole number of cents.');
  }
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw validationError('Ticket capacity must be a positive whole number.');
  }
  if (event.status !== 'draft') {
    throw new DomainError('INVALID_STATE', 'Ticket tiers can only be added to draft events.');
  }

  const tier = {
    id: newId(store.tiers),
    eventId,
    name: tierName,
    priceCents,
    capacity,
    sold: 0
  };
  store.tiers.set(tier.id, tier);
  event.tierIds.push(tier.id);
  return tier;
}

export function publishEvent(
  store,
  eventId,
  { nowMs = Date.now(), holdMs = DEFAULT_HOLD_MS } = {}
) {
  assertStore(store);
  const event = requireEvent(store, eventId);
  if (event.status !== 'draft') {
    throw new DomainError('INVALID_STATE', 'Only draft events can be published.');
  }
  if (event.tierIds.length === 0) {
    throw new DomainError('INVALID_STATE', 'An event needs at least one ticket tier before publishing.');
  }
  event.status = 'published';
  for (const tierId of event.tierIds) {
    promoteAvailableWaitlist(store, event, store.tiers.get(tierId), { nowMs, holdMs });
  }
  return event;
}

export function unpublishEvent(store, eventId) {
  assertStore(store);
  const event = requireEvent(store, eventId);
  if (event.status !== 'published') {
    throw new DomainError('INVALID_STATE', 'Only published events can be unpublished.');
  }
  event.status = 'draft';
  return event;
}

function summarizeEvent(store, event) {
  const tiers = event.tierIds.map((tierId) => {
    const tier = store.tiers.get(tierId);
    return {
      id: tier.id,
      name: tier.name,
      priceCents: tier.priceCents,
      capacity: tier.capacity,
      sold: tier.sold,
      availableSeats: tierAvailability(tier)
    };
  });
  return {
    id: event.id,
    title: event.title,
    category: event.category ?? 'Community',
    description: event.description ?? 'Join your community for a memorable local event.',
    city: event.city,
    venue: event.venue,
    date: event.date,
    status: event.status,
    tiers,
    cheapestPriceCents: tiers.reduce(
      (cheapest, tier) => cheapest === null
        ? tier.priceCents
        : Math.min(cheapest, tier.priceCents),
      null
    ),
    availableSeats: tiers.reduce((total, tier) => total + tier.availableSeats, 0)
  };
}

export function listEventSummaries(store, options = {}) {
  assertStore(store);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw validationError('Summary options must be an object.');
  }
  const { publishedOnly = true } = options;
  if (typeof publishedOnly !== 'boolean') {
    throw validationError('publishedOnly must be a boolean.');
  }
  const events = Array.from(store.events.values());
  return events
    .filter((event) => !publishedOnly || event.status === 'published')
    .map((event) => summarizeEvent(store, event));
}

export function createBookingFromReservation(
  store,
  eventId,
  tierId,
  userId,
  quantity,
  { nowMs = Date.now(), holdMs = DEFAULT_HOLD_MS } = {}
) {
  assertStore(store);
  const event = requireEvent(store, eventId);
  const tier = requireTier(store, tierId);
  validateQuantity(quantity);
  if (tier.eventId !== event.id) {
    throw validationError('Ticket tier does not belong to this event.');
  }
  if (event.status !== 'published') {
    throw new DomainError('INVALID_STATE', 'Tickets can only be booked for published events.');
  }
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw validationError('A booking owner is required.');
  }
  if (!Number.isSafeInteger(tier.sold) || tier.sold < quantity) {
    throw new DomainError('INVALID_STATE', 'Reserved ticket inventory is invalid.');
  }
  const booking = makeBooking(
    store,
    event,
    tier,
    quantity,
    null,
    nowMs,
    holdMs,
    false
  );
  booking.userId = userId;
  return booking;
}

export function bookTickets(store, eventId, tierId, quantity, options = {}) {
  assertStore(store);
  const event = requireEvent(store, eventId);
  const tier = requireTier(store, tierId);
  validateQuantity(quantity);

  if (tier.eventId !== event.id) {
    throw validationError('Ticket tier does not belong to this event.');
  }
  if (event.status !== 'published') {
    throw new DomainError('INVALID_STATE', 'Tickets can only be booked for published events.');
  }
  validateBookingAmount(tier, quantity);
  if (store.waitlists.get(tier.id)?.isEmpty() === false) {
    throw new DomainError('SOLD_OUT', 'An earlier waitlist request has priority.');
  }
  if (quantity > tierAvailability(tier)) {
    throw new DomainError('SOLD_OUT', 'Not enough tickets are available.');
  }
  const nowMs = options.nowMs ?? Date.now();
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS;
  return makeBooking(store, event, tier, quantity, null, nowMs, holdMs);
}

export function findBookingByReference(store, reference) {
  assertStore(store);
  if (typeof reference !== 'string' || reference.trim() === '') {
    throw validationError('A booking reference is required.');
  }
  const bookingId = store.bookingsByReference.get(reference.trim().toUpperCase());
  return bookingId ? store.bookings.get(bookingId) ?? null : null;
}

export function joinWaitlist(store, tierId, attendeeName, quantity) {
  assertStore(store);
  const tier = requireTier(store, tierId);
  const event = requireEvent(store, tier.eventId);
  const name = requiredText(attendeeName, 'Attendee name');
  validateQuantity(quantity);
  validateBookingAmount(tier, quantity);

  if (event.status !== 'published') {
    throw new DomainError('INVALID_STATE', 'The waitlist is only open for published events.');
  }
  let queue = store.waitlists.get(tierId);
  if ((!queue || queue.isEmpty()) && quantity <= tierAvailability(tier)) {
    throw new DomainError('INVALID_STATE', 'Tickets are available; book directly instead.');
  }

  if (!queue) {
    queue = new WaitlistQueue();
    store.waitlists.set(tierId, queue);
  }
  const entry = {
    id: newId(),
    attendeeName: name,
    quantity,
    joinedAt: new Date().toISOString()
  };
  queue.enqueue(entry);
  return entry;
}

export function cancelBooking(store, reference) {
  assertStore(store);
  const booking = findBookingByReference(store, reference);
  if (!booking) {
    throw new DomainError('NOT_FOUND', 'Booking reference not found.');
  }
  if (booking.status !== 'pending') {
    throw new DomainError('INVALID_STATE', 'Only pending bookings can be cancelled.');
  }

  const tier = requireTier(store, booking.tierId);
  const event = requireEvent(store, booking.eventId);
  if (booking.seatsReleased || tier.sold < booking.quantity) {
    throw new DomainError('INVALID_STATE', 'Booking inventory state is invalid.');
  }
  booking.status = 'cancelled';
  tier.sold -= booking.quantity;
  booking.seatsReleased = true;
  const promotedBookings = event.status === 'published'
    ? promoteAvailableWaitlist(store, event, tier)
    : [];
  return {
    booking,
    promotedBooking: promotedBookings[0] ?? null,
    promotedBookings
  };
}
