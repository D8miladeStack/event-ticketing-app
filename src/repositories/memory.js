
import { createStore } from '../domain/inventory.js';
import { WaitlistQueue } from '../domain/waitlistQueue.js';

export class MemoryRepository {
  constructor({ store = createStore() } = {}) {
    this.store = store;

    // Ensures transactions execute one at a time.
    this.transactionTail = Promise.resolve();
  }

  async withTransaction(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('Transaction callback must be a function');
    }

    // Wait for the previous transaction to finish.
    const previousTransaction = this.transactionTail;

    let releaseTransaction;

    this.transactionTail = new Promise((resolve) => {
      releaseTransaction = resolve;
    });

    await previousTransaction;

    try {
      const collections = {
        events: this.store.events,
        tiers: this.store.tiers,
        bookings: this.store.bookings,
        bookingsByReference: this.store.bookingsByReference,
        waitlists: this.store.waitlists
      };
      // Capture every collection and its nested data.
      const snapshot = structuredClone(this.store);

      try {
        return await callback(this.store);
      } catch (error) {
        // Restore the original Maps without replacing their identities.
        this.store.events = collections.events;
        this.store.tiers = collections.tiers;
        this.store.bookings = collections.bookings;
        this.store.bookingsByReference = collections.bookingsByReference;
        this.store.waitlists = collections.waitlists;

        this.#restoreMap(collections.events, snapshot.events);
        this.#restoreMap(collections.tiers, snapshot.tiers);
        this.#restoreMap(collections.bookings, snapshot.bookings);
        this.#restoreMap(
          collections.bookingsByReference,
          snapshot.bookingsByReference
        );

        // structuredClone does not preserve custom class prototypes.
        // Reconstruct each linked-list queue in its original FIFO order.
        this.#restoreWaitlists(collections.waitlists, snapshot.waitlists);

        throw error;
      }
    } finally {
      releaseTransaction();
    }
  }

  #restoreMap(target, snapshot) {
    target.clear();

    for (const [key, value] of snapshot) {
      target.set(key, value);
    }
  }

  #restoreWaitlists(target, snapshot) {
    target.clear();

    for (const [tierId, snapshotQueue] of snapshot) {
      const items = [];

      for (
        let node = snapshotQueue.head;
        node !== null;
        node = node.next
      ) {
        items.push(node.value);
      }

      target.set(
        tierId,
        new WaitlistQueue(items)
      );
    }
  }

  async getDomainStore() {
    return this.store;
  }

  async saveEvent(event) {
    this.store.events.set(event.id, event);
    return event;
  }

  async getEvent(eventId) {
    return this.store.events.get(eventId) ?? null;
  }

  async listEvents() {
    return Array.from(this.store.events.values());
  }

  async saveTier(tier) {
    this.store.tiers.set(tier.id, tier);
    return tier;
  }

  async getTier(tierId) {
    return this.store.tiers.get(tierId) ?? null;
  }

  async listTiersForEvent(eventId) {
    const event = this.store.events.get(eventId);

    if (!event) {
      return [];
    }

    return event.tierIds
      .map((tierId) => this.store.tiers.get(tierId))
      .filter(Boolean);
  }

  async saveBooking(booking) {
    this.store.bookings.set(booking.id, booking);
    this.store.bookingsByReference.set(
      booking.reference,
      booking.id
    );

    return booking;
  }

  async getBooking(bookingId) {
    return this.store.bookings.get(bookingId) ?? null;
  }

  async getBookingByReference(reference) {
    if (typeof reference !== 'string') {
      return null;
    }

    const bookingId = this.store.bookingsByReference.get(
      reference.trim().toUpperCase()
    );

    return bookingId
      ? this.store.bookings.get(bookingId) ?? null
      : null;
  }

  async listBookings() {
    return Array.from(this.store.bookings.values());
  }
}
