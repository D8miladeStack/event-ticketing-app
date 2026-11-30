import { createStore } from '../domain/inventory.js';

export class MemoryRepository {
  constructor({ store = createStore() } = {}) {
    this.store = store;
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
    this.store.bookingsByReference.set(booking.reference, booking.id);
    return booking;
  }

  async getBooking(bookingId) {
    return this.store.bookings.get(bookingId) ?? null;
  }

  async getBookingByReference(reference) {
    if (typeof reference !== 'string') {
      return null;
    }
    const bookingId = this.store.bookingsByReference.get(reference.trim().toUpperCase());
    return bookingId ? this.store.bookings.get(bookingId) ?? null : null;
  }

  async listBookings() {
    return Array.from(this.store.bookings.values());
  }
}
