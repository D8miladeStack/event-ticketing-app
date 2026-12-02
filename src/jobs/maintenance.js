import { DomainError } from '../domain/errors.js';
import { bookingHoldDeadline, DEFAULT_HOLD_MS } from '../domain/inventory.js';

export { DEFAULT_HOLD_MS };

export class MaintenanceJob {
  constructor({ repository, seatService, clock, holdMs = DEFAULT_HOLD_MS, logger = console.error, operationLock }) {
    if (!repository || !seatService) throw new TypeError('MaintenanceJob requires repository and seatService.');
    if (!Number.isSafeInteger(holdMs) || holdMs < 0) {
      throw new TypeError('Booking hold duration must be a non-negative whole number of milliseconds.');
    }
    this.repository = repository;
    this.seatService = seatService;
    this.clock = clock;
    this.holdMs = holdMs;
    this.logger = logger;
    this.running = false;
    this.operationLock = operationLock;
  }

  async expireOne(reference, now) {
    const expire = async () => {
      return this.repository.withTransaction(async (store) => {
        const booking = store.bookings.values()
          .find((candidate) => candidate.reference === reference);
        if (!booking || booking.status !== 'pending' || booking.seatsReleased) return false;
        const tier = store.tiers.get(booking.tierId);
        if (!tier || tier.sold < booking.quantity) {
          throw new DomainError('INVALID_STATE', 'Booking inventory state is invalid.');
        }
        booking.status = 'cancelled';
        booking.cancelledAt = new Date(now).toISOString();
        booking.seatsReleased = true;
        tier.sold -= booking.quantity;
        await this.repository.saveBooking(booking);
        await this.seatService.processTier(store, tier.id);
        return true;
      });
    };

    if (this.operationLock) {
      return this.operationLock.run(reference, expire);
    }
    return expire();
  }

  async run() {
    if (this.running) return { skipped: true, expiredCount: 0 };
    this.running = true;
    const now = this.clock?.now?.() ?? Date.now();
    let expiredCount = 0;
    try {
      await this.seatService.expireOffers();
      const bookings = await this.repository.listBookings();
      for (const snapshot of bookings) {
        if (snapshot.status !== 'pending') continue;
        const deadline = bookingHoldDeadline(snapshot, this.holdMs);
        if (!Number.isFinite(deadline) || deadline > now) continue;
        try {
          const expired = await this.expireOne(snapshot.reference, now);
          if (expired) expiredCount++;
        } catch (error) {
          this.logger(`Unable to expire booking ${snapshot.reference}: ${error.message}`);
        }
      }
      return { skipped: false, expiredCount };
    } finally {
      this.running = false;
    }
  }

}
