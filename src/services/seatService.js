import { DomainError, validationError } from '../domain/errors.js';
import {
  createBookingFromReservation,
  DEFAULT_HOLD_MS,
  promoteAvailableWaitlist
} from '../domain/inventory.js';
import { newId } from '../domain/ids.js';

export const OFFER_DURATION_MS = 15 * 60 * 1000;

export class SeatService {
  constructor({
    repository,
    clock,
    offerDurationMs = OFFER_DURATION_MS,
    bookingHoldMs = DEFAULT_HOLD_MS,
    logger = console.error
  }) {
    if (!repository) throw new TypeError('SeatService requires a repository.');
    if (!Number.isSafeInteger(offerDurationMs) || offerDurationMs < 0) {
      throw new TypeError('Offer duration must be a non-negative whole number of milliseconds.');
    }
    if (!Number.isSafeInteger(bookingHoldMs) || bookingHoldMs < 0) {
      throw new TypeError('Booking hold duration must be a non-negative whole number of milliseconds.');
    }
    this.repository = repository;
    this.clock = clock;
    this.offerDurationMs = offerDurationMs;
    this.bookingHoldMs = bookingHoldMs;
    this.logger = logger;
  }

  now() {
    const now = this.clock?.now?.() ?? Date.now();
    if (!Number.isSafeInteger(now)) {
      throw new DomainError('INVALID_STATE', 'The system clock returned an invalid timestamp.');
    }
    return now;
  }

  async expireOffers() {
    const now = this.now();
    const offerIds = Array.from(this.repository.store.offers.values())
      .filter((offer) => offer.status === 'active' && offer.expiresAtMs <= now)
      .map((offer) => offer.id);
    const expiredOfferIds = [];

    for (const offerId of offerIds) {
      try {
        const expired = await this.repository.withTransaction(async (store) => {
          const offer = store.offers.get(offerId);
          if (!offer || offer.status !== 'active' || offer.expiresAtMs > now) return false;
          const tier = store.tiers.get(offer.tierId);
          if (!tier || offer.reservationReleased || tier.sold < offer.quantity) {
            throw new DomainError('INVALID_STATE', 'Waitlist offer inventory state is invalid.');
          }
          offer.status = 'expired';
          offer.expiredAt = new Date(now).toISOString();
          tier.sold -= offer.quantity;
          offer.reservationReleased = true;
          await this.processTier(store, tier.id);
          return true;
        });
        if (expired) expiredOfferIds.push(offerId);
      } catch (error) {
        this.logger(`Unable to expire waitlist offer ${offerId}: ${error.message}`);
      }
    }
    return expiredOfferIds;
  }

  async processTier(store, tierId) {
    const tier = store.tiers.get(tierId);
    if (!tier) return [];
    const event = store.events.get(tier.eventId);
    if (!event || event.status !== 'published') return [];
    if (tier.capacity - tier.sold <= 0) return [];

    const now = this.now();
    const promotedBookings = promoteAvailableWaitlist(store, event, tier, {
      nowMs: now,
      holdMs: this.bookingHoldMs
    });
    for (const booking of promotedBookings) {
      await this.repository.saveBooking(booking);
    }

    const queue = store.waitlists.get(tierId);
    if (!queue || queue.isEmpty()) return [];

    const offers = [];
    let first = queue.peek();
    while (
      first?.userId &&
      first.quantity <= tier.capacity - tier.sold
    ) {
      const entry = queue.dequeue();
      tier.sold += entry.quantity;
      const offerNow = this.now();
      const expiresAtMs = offerNow + this.offerDurationMs;
      if (!Number.isSafeInteger(expiresAtMs)) {
        throw new DomainError('INVALID_STATE', 'Waitlist offer expiry is invalid.');
      }
      const offer = {
        id: newId(store.offers),
        userId: entry.userId,
        tierId,
        eventId: tier.eventId,
        quantity: entry.quantity,
        status: 'active',
        createdAt: new Date(offerNow).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        expiresAtMs,
        reservationReleased: false
      };
      store.offers.set(offer.id, offer);
      offers.push(offer);
      first = queue.peek();
    }
    return offers;
  }

  async processReleasedCapacity(tierId) {
    await this.repository.withTransaction(async (store) => this.processTier(store, tierId));
  }

  async listActiveOffersForUser(userId) {
    await this.expireOffers();
    return Array.from(this.repository.store.offers.values())
      .filter((offer) => offer.userId === userId && offer.status === 'active')
      .map((offer) => ({ ...offer }));
  }

  async accept(userId, offerId) {
    if (typeof userId !== 'string' || userId.trim() === '') {
      throw new DomainError('UNAUTHENTICATED', 'An authenticated user is required.');
    }
    if (typeof offerId !== 'string' || offerId.trim() === '') {
      throw validationError('Offer ID is required.');
    }

    const result = await this.repository.withTransaction(async (store) => {
      const offer = store.offers.get(offerId.trim());
      if (!offer) throw new DomainError('NOT_FOUND', 'Offer not found.');
      if (offer.userId !== userId) {
        throw new DomainError('FORBIDDEN', 'This offer belongs to another attendee.');
      }
      if (offer.status !== 'active') {
        throw new DomainError(
          offer.status === 'expired' ? 'OFFER_EXPIRED' : 'INVALID_STATE',
          offer.status === 'expired'
            ? 'The waitlist offer has expired.'
            : 'The waitlist offer is no longer active.'
        );
      }

      const now = this.now();
      if (offer.expiresAtMs <= now) {
        const tier = store.tiers.get(offer.tierId);
        if (!tier || offer.reservationReleased || tier.sold < offer.quantity) {
          throw new DomainError('INVALID_STATE', 'Waitlist offer inventory state is invalid.');
        }
        offer.status = 'expired';
        offer.expiredAt = new Date(now).toISOString();
        tier.sold -= offer.quantity;
        offer.reservationReleased = true;
        await this.processTier(store, offer.tierId);
        return { expired: true };
      }

      const tier = store.tiers.get(offer.tierId);
      if (!tier || offer.reservationReleased || tier.sold < offer.quantity) {
        throw new DomainError('INVALID_STATE', 'Waitlist offer inventory state is invalid.');
      }
      const booking = createBookingFromReservation(
        store,
        offer.eventId,
        offer.tierId,
        userId,
        offer.quantity,
        { nowMs: now, holdMs: this.bookingHoldMs }
      );
      offer.status = 'accepted';
      offer.acceptedAt = new Date(now).toISOString();
      offer.bookingReference = booking.reference;
      await this.repository.saveBooking(booking);

      return {
        offer: { ...offer },
        booking: {
          id: booking.id,
          reference: booking.reference,
          eventId: booking.eventId,
          tierId: booking.tierId,
          quantity: booking.quantity,
          amountCents: booking.amountCents,
          status: booking.status,
          createdAt: booking.createdAt
        }
      };
    });

    if (result.expired) {
      throw new DomainError('OFFER_EXPIRED', 'The waitlist offer has expired.');
    }
    return result;
  }
}
