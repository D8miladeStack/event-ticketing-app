import { DomainError, validationError } from '../domain/errors.js';
import { WaitlistQueue } from '../domain/waitlistQueue.js';
import { randomUUID } from 'node:crypto';

export class WaitlistService {
  constructor({ repository, clock }) {
    if (!repository) throw new TypeError('WaitlistService requires a repository.');
    this.repository = repository;
    this.clock = clock;
  }

  async join(userId, input) {
    if (typeof userId !== 'string' || userId.trim() === '') {
      throw new DomainError('UNAUTHENTICATED', 'An authenticated user is required.');
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw validationError('Waitlist details must be a JSON object.');
    }
    const quantity = input.quantity === undefined
      ? 1
      : input.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
      throw validationError('Ticket quantity must be a whole number from 1 to 10.');
    }

    const attendeeId = userId.trim();
    return this.repository.withTransaction(async (store) => {
      const tier = store.tiers.get(input.tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found.');
      const event = store.events.get(tier.eventId);
      if (!event) throw new DomainError('NOT_FOUND', 'Event not found.');
      if (event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'The waitlist is only open for published events.');
      }
      if (tier.capacity - tier.sold !== 0) {
        throw new DomainError('NOT_SOLD_OUT', 'Tickets are still available for this tier.');
      }

      const alreadyHasOffer = Array.from(store.offers.values()).some((offer) =>
        offer.userId === attendeeId &&
        offer.tierId === tier.id &&
        offer.status === 'active'
      );
      if (alreadyHasOffer) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'Attendee already has an active offer for this tier.');
      }

      let queue = store.waitlists.get(tier.id);
      if (!queue) {
        queue = new WaitlistQueue();
        store.waitlists.set(tier.id, queue);
      }
      if (queue.toArray().some((entry) => entry.userId === attendeeId)) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'Attendee is already on this waitlist.');
      }

      const entry = {
        id: randomUUID(),
        userId: attendeeId,
        tierId: tier.id,
        eventId: event.id,
        quantity,
        joinedAt: new Date(this.clock?.now?.() ?? Date.now()).toISOString()
      };
      queue.enqueue(entry);
      return { entry: { id: entry.id, tierId: tier.id, eventId: event.id, quantity: entry.quantity }, position: queue.length };
    });
  }

  async listForUser(userId) {
    const entries = [];
    for (const [tierId, queue] of this.repository.store.waitlists) {
      for (const entry of queue) {
        if (entry.userId === userId) entries.push({ ...entry, tierId });
      }
    }
    return entries;
  }
}
