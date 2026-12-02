import { DomainError, validationError } from '../domain/errors.js';
import {
  bookTickets,
  cancelBooking
} from '../domain/inventory.js';
import { assertTransition } from '../domain/bookingStateMachine.js';

function requireUserId(userId) {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new DomainError('UNAUTHENTICATED', 'An authenticated user is required.');
  }
  return userId.trim();
}

function requireBookingObject(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError('Booking details must be a JSON object.');
  }
}

function toApiBooking(booking) {
  return {
    id: booking.id,
    reference: booking.reference,
    eventId: booking.eventId,
    tierId: booking.tierId,
    quantity: booking.quantity,
    amountCents: booking.amountCents,
    status: booking.status,
    createdAt: booking.createdAt
  };
}

export class BookingService {
  constructor({ repository, paymentGateway }) {
    if (!repository || !paymentGateway || typeof paymentGateway.charge !== 'function') {
      throw new TypeError('BookingService requires a repository and payment gateway.');
    }
    this.repository = repository;
    this.paymentGateway = paymentGateway;
    this.bookingOperations = new Map();
  }


  async createBooking(userId, input) {
    const attendeeId = requireUserId(userId);
    requireBookingObject(input);

    return this.repository.withTransaction(async (store) => {
      const tier = store.tiers.get(input.tierId);

      if (!tier) {
        throw new DomainError('NOT_FOUND', 'Ticket tier not found.');
      }

      const booking = bookTickets(
        store,
        tier.eventId,
        tier.id,
        input.quantity
      );

      booking.userId = attendeeId;

      await this.repository.saveBooking(booking);

      return toApiBooking(booking);
    });
  }

  async getBooking(userId, reference) {
    const attendeeId = requireUserId(userId);
    const booking = await this.#ownedBooking(attendeeId, reference);
    return toApiBooking(booking);
  }

  async listBookingsForUser(userId) {
    const attendeeId = requireUserId(userId);
    const bookings = (await this.repository.listBookings())
      .filter((booking) => booking.userId === attendeeId);
    return Promise.all(bookings.map(async (booking) => {
      const event = await this.repository.getEvent(booking.eventId);
      const tier = await this.repository.getTier(booking.tierId);
      return {
        ...toApiBooking(booking),
        eventTitle: event?.title ?? 'Event',
        tierName: tier?.name ?? 'Ticket'
      };
    }));
  }

  async payBooking(userId, reference, paymentToken) {
    return this.#withBookingOperation(reference, async () => {
      const attendeeId = requireUserId(userId);
      const booking = await this.#ownedBooking(attendeeId, reference);

      assertTransition(booking.status, 'paid');

      if (typeof paymentToken !== 'string' || paymentToken.trim() === '') {
        throw validationError('paymentToken is required.');
      }

      // Keep external I/O outside the repository transaction lock.
      const result = await this.paymentGateway.charge(
        paymentToken,
        booking.amountCents
      );

      if (!result || typeof result.success !== 'boolean') {
        throw new DomainError(
          'PAYMENT_GATEWAY_ERROR',
          'The payment gateway returned an invalid response.'
        );
      }

      if (result.success === false) {
        throw new DomainError('PAYMENT_DECLINED', 'The mock payment was declined.');
      }

      return this.repository.withTransaction(async () => {
        const currentBooking = await this.#ownedBooking(attendeeId, reference);

        assertTransition(currentBooking.status, 'paid');
        currentBooking.status = 'paid';

        await this.repository.saveBooking(currentBooking);

        return toApiBooking(currentBooking);
      });
    });
  }

  async cancelBooking(userId, reference) {
    return this.#withBookingOperation(reference, async () => {
      const attendeeId = requireUserId(userId);

      return this.repository.withTransaction(async (store) => {
        const booking = await this.#ownedBooking(attendeeId, reference);

        assertTransition(booking.status, 'cancelled');

        const result = cancelBooking(store, booking.reference);

        await this.repository.saveBooking(result.booking);

        for (const promotedBooking of result.promotedBookings) {
          await this.repository.saveBooking(promotedBooking);
        }

        return toApiBooking(result.booking);
      });
    });
  }


  async #ownedBooking(userId, reference) {
    const booking = await this.repository.getBookingByReference(reference);
    if (!booking) {
      throw new DomainError('NOT_FOUND', 'Booking not found.');
    }
    if (booking.userId !== userId) {
      throw new DomainError('FORBIDDEN', 'You do not own this booking.');
    }
    return booking;
  }

  async #withBookingOperation(reference, operation) {
    const key = typeof reference === 'string'
      ? reference.trim().toUpperCase()
      : String(reference);
    const previous = this.bookingOperations.get(key) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => current);
    this.bookingOperations.set(key, queued);

    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.bookingOperations.get(key) === queued) {
        this.bookingOperations.delete(key);
      }
    }
  }
}
