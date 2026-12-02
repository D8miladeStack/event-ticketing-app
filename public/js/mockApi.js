  import { mockEvents } from './mockData.js';

export const MOCK_BOOKING_HOLD_MS = 10 * 60 * 1000;

const DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const MAX_TICKETS_PER_BOOKING = 10;

export class MockApiError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MockApiError';
    this.code = code;
    this.body = { error: { code, message } };
  }
}

function fail(code, message) {
  throw new MockApiError(code, message);
}

function parseIsoDate(value, label, includeDateEnd = false) {
  if (typeof value !== 'string') {
    fail('VALIDATION', `${label} must be an ISO date string.`);
  }

  const match = DATE_PATTERN.exec(value);
  if (!match) {
    fail('VALIDATION', `${label} must be an ISO date string.`);
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = hourText === undefined ? 0 : Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const daysInMonth = [
    31,
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31
  ][month - 1];

  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > (daysInMonth || 0) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (zone && zone !== 'Z' &&
      (Number(zone.slice(1, 3)) > 14 ||
        Number(zone.slice(4, 6)) > 59 ||
        (Number(zone.slice(1, 3)) === 14 && Number(zone.slice(4, 6)) !== 0)))
  ) {
    fail('VALIDATION', `${label} is not a real date.`);
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    fail('VALIDATION', `${label} is not a real date.`);
  }

  return includeDateEnd && hourText === undefined
    ? timestamp + 86_399_999
    : timestamp;
}

function validateCriteria(criteria, sortBy) {
  if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) {
    fail('VALIDATION', 'Search criteria must be an object.');
  }

  for (const key of ['q', 'city']) {
    if (criteria[key] !== undefined && typeof criteria[key] !== 'string') {
      fail('VALIDATION', `${key === 'q' ? 'Search text' : 'City'} must be a string.`);
    }
  }

  const from = criteria.from === undefined
    ? null
    : parseIsoDate(criteria.from, 'Start date');
  const to = criteria.to === undefined
    ? null
    : parseIsoDate(criteria.to, 'End date', true);
  if (from !== null && to !== null && from > to) {
    fail('VALIDATION', 'Start date must not be after end date.');
  }

  let maxPriceCents;
  if (criteria.maxPriceCents !== undefined && criteria.maxPriceCents !== '') {
    const rawPrice = criteria.maxPriceCents;
    if (
      (typeof rawPrice !== 'number' && typeof rawPrice !== 'string') ||
      (typeof rawPrice === 'string' && !/^\d+$/.test(rawPrice)) ||
      !Number.isSafeInteger(Number(rawPrice)) ||
      Number(rawPrice) < 0
    ) {
      fail('VALIDATION', 'Maximum price must be a non-negative whole number of cents.');
    }
    maxPriceCents = Number(rawPrice);
  }

  if (
    criteria.onlyAvailable !== undefined &&
    typeof criteria.onlyAvailable !== 'boolean'
  ) {
    fail('VALIDATION', 'onlyAvailable must be a boolean.');
  }

  const selectedSort = criteria.sortBy ?? sortBy;
  if (!['date', 'price', 'availability'].includes(selectedSort)) {
    fail('VALIDATION', 'Sort option must be date, price, or availability.');
  }

  return {
    query: criteria.q?.trim().toLowerCase() ?? '',
    city: criteria.city?.trim().toLowerCase() ?? '',
    from,
    to,
    maxPriceCents,
    onlyAvailable: criteria.onlyAvailable ?? false,
    sortBy: selectedSort
  };
}

function tierResponse(tier) {
  return {
    id: tier.id,
    name: tier.name,
    priceCents: tier.priceCents,
    capacity: tier.capacity,
    sold: tier.sold,
    seatsLeft: Math.max(0, tier.capacity - tier.sold)
  };
}

function eventResponse(event) {
  const tiers = event.tiers.map(tierResponse);
  return {
    id: event.id,
    title: event.title,
    city: event.city,
    venue: event.venue,
    description: event.description ?? '',
    startsAt: event.startsAt,
    status: event.status,
    seatsLeft: tiers.reduce((total, tier) => total + tier.seatsLeft, 0),
    tiers
  };
}

function compareEvents(left, right, sortBy) {
  let order = 0;
  if (sortBy === 'date') {
    order = left.startsAt.slice(0, 10).localeCompare(right.startsAt.slice(0, 10));
  } else if (sortBy === 'price') {
    if (left.cheapestPriceCents === null && right.cheapestPriceCents !== null) {
      order = 1;
    } else if (left.cheapestPriceCents !== null && right.cheapestPriceCents === null) {
      order = -1;
    } else if (
      left.cheapestPriceCents !== null &&
      right.cheapestPriceCents !== null
    ) {
      order = left.cheapestPriceCents - right.cheapestPriceCents;
    }
  } else {
    order = right.seatsLeft - left.seatsLeft;
  }

  return order || left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
}

export function createMockApi({
  events = mockEvents,
  bookings = [],
  now = Date.now,
  holdDurationMs = MOCK_BOOKING_HOLD_MS
} = {}) {
  if (!Array.isArray(events) || !Array.isArray(bookings)) {
    throw new TypeError('Mock API events and bookings must be arrays.');
  }
  if (typeof now !== 'function') {
    throw new TypeError('Mock API clock must be a function.');
  }
  if (!Number.isSafeInteger(holdDurationMs) || holdDurationMs < 1) {
    throw new TypeError('Mock booking hold duration must be a positive whole number.');
  }

  const eventRecords = structuredClone(events);
  const bookingRecords = new Map(
    structuredClone(bookings).map((booking) => [booking.reference, booking])
  );
  let nextBookingId = bookingRecords.size;

  function expireBookings() {
    const currentTime = now();
    for (const booking of bookingRecords.values()) {
      if (booking.status !== 'pending' || Date.parse(booking.holdExpiresAt) > currentTime) {
        continue;
      }

      const event = eventRecords.find((record) => record.id === booking.eventId);
      const tier = event?.tiers.find((record) => record.id === booking.tierId);
      if (tier) {
        tier.sold = Math.max(0, tier.sold - booking.quantity);
      }
      booking.status = 'expired';
    }
  }

  async function listEvents(criteria = {}, sortBy = 'date') {
    expireBookings();
    const filters = validateCriteria(criteria, sortBy);
    const summaries = eventRecords
      .filter((event) => event.status === 'published')
      .map((event) => {
        const tiers = event.tiers.map(tierResponse);
        const prices = tiers.map((tier) => tier.priceCents);
        return {
          ...eventResponse(event),
          cheapestPriceCents: prices.length === 0 ? null : Math.min(...prices)
        };
      });

    const results = summaries.filter((event) => {
      if (
        filters.query &&
        !event.title.toLowerCase().includes(filters.query) &&
        !event.venue.toLowerCase().includes(filters.query)
      ) {
        return false;
      }
      if (filters.city && event.city.toLowerCase() !== filters.city) {
        return false;
      }

      if (filters.from !== null || filters.to !== null) {
        const date = parseIsoDate(event.startsAt, 'Event date');
        if (filters.from !== null && date < filters.from) {
          return false;
        }
        if (filters.to !== null && date > filters.to) {
          return false;
        }
      }

      if (
        filters.maxPriceCents !== undefined &&
        (event.cheapestPriceCents === null ||
          event.cheapestPriceCents > filters.maxPriceCents)
      ) {
        return false;
      }
      return !filters.onlyAvailable || event.seatsLeft > 0;
    });

    results.sort((left, right) => compareEvents(left, right, filters.sortBy));
    return { events: structuredClone(results) };
  }

  async function getEvent(eventId) {
    expireBookings();
    const event = eventRecords.find(
      (record) => record.id === eventId && record.status === 'published'
    );
    if (!event) {
      fail('NOT_FOUND', 'Event not found.');
    }
    return { event: structuredClone(eventResponse(event)) };
  }

  async function createBooking(input) {
    expireBookings();
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      fail('VALIDATION', 'Booking details must be a JSON object.');
    }

    const { tierId, quantity } = input;
    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_TICKETS_PER_BOOKING
    ) {
      fail(
        'VALIDATION',
        `Ticket quantity must be a whole number from 1 to ${MAX_TICKETS_PER_BOOKING}.`
      );
    }

    const event = eventRecords.find(
      (record) => record.status === 'published' &&
        record.tiers.some((tier) => tier.id === tierId)
    );
    const tier = event?.tiers.find((record) => record.id === tierId);
    if (!event || !tier) {
      fail('NOT_FOUND', 'Ticket tier not found.');
    }

    const seatsLeft = tier.capacity - tier.sold;
    if (quantity > seatsLeft) {
      fail('SOLD_OUT', 'Not enough tickets are available.');
    }

    const amountCents = tier.priceCents * quantity;
    if (!Number.isSafeInteger(amountCents)) {
      fail('VALIDATION', 'Booking total exceeds the supported whole-cent range.');
    }

    tier.sold += quantity;
    nextBookingId++;
    let reference = `TKT-${String(nextBookingId).padStart(8, '0')}`;
    while (bookingRecords.has(reference)) {
      nextBookingId++;
      reference = `TKT-${String(nextBookingId).padStart(8, '0')}`;
    }

    const createdAtMs = now();
    const createdAt = new Date(createdAtMs).toISOString();
    const booking = {
      id: `booking-${nextBookingId}`,
      reference,
      eventId: event.id,
      tierId: tier.id,
      quantity,
      amountCents,
      status: 'pending',
      createdAt,
      holdExpiresAt: new Date(createdAtMs + holdDurationMs).toISOString()
    };
    bookingRecords.set(reference, booking);
    return { booking: structuredClone(booking) };
  }

  async function pay(reference, paymentToken) {
    expireBookings();
    const booking = bookingRecords.get(reference);
    if (!booking) {
      fail('NOT_FOUND', 'Booking not found.');
    }
    if (booking.status !== 'pending') {
      fail('INVALID_TRANSITION', `Booking cannot be paid from "${booking.status}" status.`);
    }
    if (!['tok_success', 'tok_declined'].includes(paymentToken)) {
      fail('VALIDATION', 'paymentToken must be tok_success or tok_declined.');
    }

    await Promise.resolve();
    expireBookings();
    if (booking.status !== 'pending') {
      fail('INVALID_TRANSITION', `Booking cannot be paid from "${booking.status}" status.`);
    }
    if (paymentToken === 'tok_declined') {
      fail('PAYMENT_DECLINED', 'The mock payment was declined.');
    }

    booking.status = 'paid';
    return { booking: structuredClone(booking) };
  }

  return { listEvents, getEvent, createBooking, pay };
}

const mockApi = createMockApi();

export const listEvents = (...args) => mockApi.listEvents(...args);
export const getEvent = (...args) => mockApi.getEvent(...args);
export const createBooking = (...args) => mockApi.createBooking(...args);
export const pay = (...args) => mockApi.pay(...args);
