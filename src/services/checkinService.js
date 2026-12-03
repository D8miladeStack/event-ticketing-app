import { DomainError, validationError } from '../domain/errors.js';
import { OperationLock } from '../lib/operationLock.js';

function requireIdentifier(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw validationError(`${label} is required.`);
  }
  return value.trim();
}

export class CheckinService {
  constructor({ repository, ticketTokenService, clock, operationLock } = {}) {
    if (
      !repository ||
      typeof repository.atomicCheckIn !== 'function' ||
      typeof repository.getTicketAdmission !== 'function' ||
      repository.databaseBackedTickets !== true
    ) {
      throw new TypeError('CheckinService requires a ticket repository.');
    }
    if (!ticketTokenService || typeof ticketTokenService.verify !== 'function') {
      throw new TypeError('CheckinService requires a ticket token service.');
    }
    this.repository = repository;
    this.ticketTokenService = ticketTokenService;
    this.clock = clock;
    this.operationLock = operationLock ?? new OperationLock();
  }

  async checkIn(staffUserId, input) {
    const staffId = requireIdentifier(staffUserId, 'Staff account ID');
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw validationError('Check-in details must be a JSON object.');
    }
    const eventId = requireIdentifier(input.eventId, 'Event ID');
    const claims = this.ticketTokenService.verify(input.token);

    if (!this.repository.isStaffAssignedToEvent(eventId, staffId)) {
      throw new DomainError('FORBIDDEN', 'You are not assigned to check tickets for this event.');
    }

    return this.operationLock.run(claims.bookingReference, async () => {
      const now = this.clock?.now?.() ?? Date.now();
      if (!Number.isSafeInteger(now) || now < 0) {
        throw new DomainError('INVALID_STATE', 'The system clock returned an invalid timestamp.');
      }
      const checkedInAt = new Date(now).toISOString();
      let admitted = false;

      await this.repository.withTransaction(async (store) => {
        admitted = this.repository.atomicCheckIn(
          claims.bookingReference,
          eventId,
          checkedInAt
        );
        if (!admitted) {
          return;
        }

        const bookingId = store.bookingsByReference.get(claims.bookingReference);
        const booking = bookingId ? store.bookings.get(bookingId) : null;
        if (booking) {
          if (booking.status !== 'paid') {
            throw new DomainError('INVALID_STATE', 'Booking state does not match its ticket record.');
          }
          booking.status = 'checked_in';
          booking.checkedInAt = checkedInAt;
          await this.repository.saveBooking(booking);
        }
      });

      if (admitted) {
        return {
          admitted: true,
          bookingReference: claims.bookingReference,
          eventId,
          checkedInAt
        };
      }

      const ticket = this.repository.getTicketAdmission(claims.bookingReference);
      if (
        !ticket ||
        ticket.eventId !== eventId ||
        ticket.status === 'cancelled' ||
        ticket.status === 'refunded' ||
        ticket.status === 'paid'
      ) {
        throw new DomainError('INVALID', 'Ticket is invalid or is not eligible for admission.');
      }
      if (ticket.status === 'checked_in' && ticket.checkedInAt) {
        return {
          admitted: false,
          duplicate: true,
          bookingReference: claims.bookingReference,
          checkedInAt: ticket.checkedInAt
        };
      }
      throw new DomainError('INVALID', 'Ticket is invalid or is not eligible for admission.');
    });
  }
}
