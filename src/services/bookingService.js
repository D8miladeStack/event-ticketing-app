import { DomainError, validationError } from '../domain/errors.js';
import {
  bookTickets,
  bookingHoldDeadline,
  DEFAULT_HOLD_MS,
  promoteAvailableWaitlist
} from '../domain/inventory.js';
import { assertTransition } from '../domain/bookingStateMachine.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { OperationLock } from '../lib/operationLock.js';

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
  constructor({
    repository,
    paymentGateway,
    clock,
    seatService,
    holdMs = DEFAULT_HOLD_MS,
    operationLock,
    ticketTokenService
  }) {
    if (!repository || !paymentGateway || typeof paymentGateway.charge !== 'function') {
      throw new TypeError('BookingService requires a repository and payment gateway.');
    }
    if (!Number.isSafeInteger(holdMs) || holdMs < 0) {
      throw new TypeError('Booking hold duration must be a non-negative whole number of milliseconds.');
    }
    this.repository = repository;
    this.paymentGateway = paymentGateway;
    this.clock = clock;
    this.seatService = seatService;
    this.holdMs = holdMs;
    this.operationLock = operationLock ?? new OperationLock();
    this.ticketTokenService = ticketTokenService ?? null;
  }
  async createBooking(userId, input) {
    const attendeeId = requireUserId(userId);
    requireBookingObject(input);

    return this.repository.withTransaction(async (store) => {
      const tier = store.tiers.get(input.tierId);

      if (!tier) {
        throw new DomainError('NOT_FOUND', 'Ticket tier not found.');
      }

      const now = this.clock?.now?.() ?? Date.now();
      const booking = bookTickets(
        store,
        tier.eventId,
        tier.id,
        input.quantity,
        { nowMs: now, holdMs: this.holdMs }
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

  async getTicketToken(userId, reference) {
    const attendeeId = requireUserId(userId);
    const booking = await this.#ownedBooking(attendeeId, reference);
    const admission = this.repository.getTicketAdmission(booking.reference);
    if (
      booking.status !== 'paid' ||
      !admission ||
      admission.status !== 'paid'
    ) {
      throw new DomainError('INVALID_TRANSITION', 'Only paid, unused bookings can receive a ticket code.');
    }
    if (!this.ticketTokenService) {
      throw new DomainError('INVALID_STATE', 'Ticket signing is not configured.');
    }
    return { token: this.ticketTokenService.sign(booking.reference) };
  }

  async previewCancellation(userId, reference) {
    const attendeeId = requireUserId(userId);
    const booking = await this.#ownedBooking(attendeeId, reference);
    if (booking.status === 'cancelled' || booking.status === 'refunded') {
      throw new DomainError('INVALID_TRANSITION', `Booking cannot transition from "${booking.status}" to "cancelled".`);
    }
    if (booking.status !== 'paid') {
      return { refundable: false, refundCents: 0, refundPercent: 0, status: booking.status };
    }
    const event = await this.repository.getEvent(booking.eventId);
    const refund = calculateRefund({
      amountCents: booking.amountCents,
      startsAt: event?.date,
      now: this.clock?.now?.() ?? Date.now()
    });
    return { ...refund, refundable: true, status: booking.status };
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
        tierName: tier?.name ?? 'Ticket',
        eventStartsAt: event?.date ?? null
      };
    }));
  }

  async payBooking(userId, reference, paymentToken) {
    return this.operationLock.run(reference, async () => {
      const attendeeId = requireUserId(userId);
      const booking = await this.#ownedBooking(attendeeId, reference);

      if (booking.status === 'pending') {
        const deadline = bookingHoldDeadline(booking, this.holdMs);
        const now = this.clock?.now?.() ?? Date.now();
        if (Number.isFinite(deadline) && deadline <= now) {
          throw new DomainError('BOOKING_EXPIRED', 'The booking hold has expired.');
        }
      }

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
        this.repository.recordPaidTicket(currentBooking);

        return toApiBooking(currentBooking);
      });
    });
  }

  async cancelBooking(userId, reference) {
    return this.operationLock.run(reference, async () => {
      const attendeeId = requireUserId(userId);
      let refund = null;
      let pendingBooking;
      let refundKey = null;
      let operationNow;

      await this.repository.withTransaction(async (store) => {
        pendingBooking = await this.#ownedBooking(attendeeId, reference);
        const admission = this.repository.getTicketAdmission(pendingBooking.reference);
        if (
          pendingBooking.status === 'cancelled' ||
          pendingBooking.status === 'refunded' ||
          pendingBooking.status === 'checked_in' ||
          admission?.status === 'checked_in'
        ) {
          throw new DomainError('INVALID_TRANSITION', `Booking cannot transition from "${pendingBooking.status}" to "cancelled".`);
        }
        operationNow = this.clock?.now?.() ?? Date.now();
        if (pendingBooking.status === 'paid') {
          const event = store.events.get(pendingBooking.eventId);
          refund = calculateRefund({
            amountCents: pendingBooking.amountCents,
            startsAt: event?.date,
            now: operationNow
          });
        } else {
          assertTransition(pendingBooking.status, 'cancelled');
        }
      });

      if (pendingBooking.status === 'paid') {
        if (typeof this.paymentGateway.refund !== 'function') {
          throw new DomainError('PAYMENT_GATEWAY_ERROR', 'The payment gateway does not support refunds.');
        }
        refundKey = `refund:${reference.trim().toUpperCase()}`;
        let attempt;
        await this.repository.withTransaction(async (store) => {
          if (!store.refundAttempts) store.refundAttempts = new Map();
          attempt = store.refundAttempts.get(refundKey);
          if (attempt) {
            refund = attempt.refund;
            return;
          }
          attempt = {
            key: refundKey,
            reference,
            refund,
            status: 'pending'
          };
          store.refundAttempts.set(refundKey, attempt);
        });

        if (attempt.status !== 'completed') {
          let gatewayResult;
          try {
            gatewayResult = await this.paymentGateway.refund(
              refundKey,
              refund.refundCents
            );
          } catch (error) {
            await this.repository.withTransaction(async (store) => {
              const current = store.refundAttempts.get(refundKey);
              current.status = 'gateway_failed';
              current.failureMessage = error.message;
            });
            throw error;
          }
          if (!gatewayResult || gatewayResult.success !== true) {
            await this.repository.withTransaction(async (store) => {
              const current = store.refundAttempts.get(refundKey);
              current.status = 'gateway_failed';
              current.failureCode = gatewayResult?.code ?? 'REFUND_FAILED';
            });
            throw new DomainError('PAYMENT_GATEWAY_ERROR', 'The refund could not be completed.');
          }
          await this.repository.withTransaction(async (store) => {
            const current = store.refundAttempts.get(refundKey);
            current.status = 'completed';
            current.gatewayRefundId = gatewayResult.refundId ?? refundKey;
          });
        }
      }

      return this.repository.withTransaction(async (store) => {
        const booking = await this.#ownedBooking(attendeeId, reference);
        const admission = this.repository.getTicketAdmission(booking.reference);
        if (
          booking.status === 'cancelled' ||
          booking.status === 'refunded' ||
          booking.status === 'checked_in' ||
          admission?.status === 'checked_in'
        ) {
          throw new DomainError('INVALID_TRANSITION', `Booking cannot transition from "${booking.status}" to "cancelled".`);
        }
        if (booking.status === 'paid') {
          assertTransition('paid', 'refunded');
          if (admission?.status === 'paid' &&
              !this.repository.updateTicketStatus(booking.reference, 'refunded')) {
            throw new DomainError('INVALID_TRANSITION', 'The ticket is no longer refundable.');
          }
          booking.status = 'refunded';
          booking.refund = {
            ...refund,
            status: 'completed'
          };
          const tier = store.tiers.get(booking.tierId);
          if (!tier || booking.seatsReleased) {
            throw new DomainError('INVALID_STATE', 'Booking inventory state is invalid.');
          }
          if (tier.sold < booking.quantity) {
            throw new DomainError('INVALID_STATE', 'Booking inventory state is invalid.');
          }
          tier.sold -= booking.quantity;
          booking.seatsReleased = true;
        } else {
          assertTransition(booking.status, 'cancelled');
          booking.status = 'cancelled';
          const tier = store.tiers.get(booking.tierId);
          if (!tier || booking.seatsReleased || tier.sold < booking.quantity) {
            throw new DomainError('INVALID_STATE', 'Booking inventory state is invalid.');
          }
          tier.sold -= booking.quantity;
          booking.seatsReleased = true;
        }

        const tier = store.tiers.get(booking.tierId);
        const event = store.events.get(booking.eventId);
        const promotedBookings = !this.seatService && event?.status === 'published' && tier
          ? promoteAvailableWaitlist(store, event, tier, {
            nowMs: operationNow,
            holdMs: this.holdMs
          })
          : [];
        await this.repository.saveBooking(booking);
        for (const promotedBooking of promotedBookings) {
          await this.repository.saveBooking(promotedBooking);
        }
        if (this.seatService && tier) {
          await this.seatService.processTier(store, tier.id);
        }
        return {
          booking: toApiBooking(booking),
          refund: refund ? { ...refund, status: 'completed' } : null
        };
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
}
