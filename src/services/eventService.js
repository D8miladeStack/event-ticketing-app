import { DomainError, validationError } from '../domain/errors.js';
import {
  addTicketTier,
  createEvent,
  DEFAULT_HOLD_MS,
  listEventSummaries,
  publishEvent,
  unpublishEvent
} from '../domain/inventory.js';
import { searchEvents } from '../domain/eventSearch.js';

function requireUserId(userId) {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new DomainError('UNAUTHENTICATED', 'An authenticated user is required.');
  }
  return userId.trim();
}

function requireObject(input, label) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError(`${label} must be a JSON object.`);
  }
}

function toApiTier(tier) {
  return {
    id: tier.id,
    eventId: tier.eventId,
    name: tier.name,
    priceCents: tier.priceCents,
    capacity: tier.capacity,
    sold: tier.sold,
    seatsLeft: tier.capacity - tier.sold
  };
}

function toApiEvent(event, tiers = []) {
  const apiTiers = tiers.map(toApiTier);
  return {
    id: event.id,
    title: event.title,
    city: event.city,
    venue: event.venue,
    startsAt: event.date,
    status: event.status,
    seatsLeft: apiTiers.reduce((total, tier) => total + tier.seatsLeft, 0),
    tiers: apiTiers
  };
}

function parseQueryCriteria(query) {
  const criteria = {};
  for (const key of ['q', 'city', 'from', 'to']) {
    const value = query.get(key);
    if (value !== null) {
      criteria[key] = value;
    }
  }

  const maxPriceCents = query.get('maxPriceCents');
  if (maxPriceCents !== null) {
    if (!/^\d+$/.test(maxPriceCents) || !Number.isSafeInteger(Number(maxPriceCents))) {
      throw validationError('maxPriceCents must be a non-negative whole number.');
    }
    criteria.maxPriceCents = Number(maxPriceCents);
  }

  const onlyAvailable = query.get('onlyAvailable');
  if (onlyAvailable !== null) {
    if (onlyAvailable !== 'true' && onlyAvailable !== 'false') {
      throw validationError('onlyAvailable must be true or false.');
    }
    criteria.onlyAvailable = onlyAvailable === 'true';
  }

  return {
    criteria,
    sortBy: query.get('sort') ?? 'date'
  };
}

export class EventService {
  constructor({ repository, clock, holdMs = DEFAULT_HOLD_MS }) {
    if (!repository) {
      throw new TypeError('EventService requires a repository.');
    }
    if (!Number.isSafeInteger(holdMs) || holdMs < 0) {
      throw new TypeError('Booking hold duration must be a non-negative whole number of milliseconds.');
    }
    this.repository = repository;
    this.clock = clock;
    this.holdMs = holdMs;
  }

  async createEvent(userId, input) {
    const organizerId = requireUserId(userId);
    requireObject(input, 'Event');
    return this.repository.withTransaction(async (store) => {
      const event = createEvent(store, {
        title: input.title,
        city: input.city,
        venue: input.venue,
        date: input.startsAt
      });
      event.organizerId = organizerId;
      await this.repository.saveEvent(event);
      return toApiEvent(event, await this.repository.listTiersForEvent(event.id));
    });
  }

  async addTicketTier(userId, eventId, input) {
    const organizerId = requireUserId(userId);
    requireObject(input, 'Ticket tier');
    return this.repository.withTransaction(async (store) => {
      const event = await this.#ownedEvent(organizerId, eventId);
      const tier = addTicketTier(store, eventId, {
        name: input.name,
        priceCents: input.priceCents,
        capacity: input.capacity
      });
      await this.repository.saveTier(tier);
      await this.repository.saveEvent(event);
      return toApiTier(tier);
    });
  }

  async publishEvent(userId, eventId) {
    const organizerId = requireUserId(userId);
    return this.repository.withTransaction(async (store) => {
      const event = await this.#ownedEvent(organizerId, eventId);
      publishEvent(store, eventId, {
        nowMs: this.clock?.now?.() ?? Date.now(),
        holdMs: this.holdMs
      });
      await this.repository.saveEvent(event);
      return toApiEvent(event, await this.repository.listTiersForEvent(eventId));
    });
  }

  async unpublishEvent(userId, eventId) {
    const organizerId = requireUserId(userId);
    return this.repository.withTransaction(async (store) => {
      const event = await this.#ownedEvent(organizerId, eventId);
      unpublishEvent(store, eventId);
      await this.repository.saveEvent(event);
      return toApiEvent(event, await this.repository.listTiersForEvent(eventId));
    });
  }

  async searchPublishedEvents(query) {
    const { criteria, sortBy } = parseQueryCriteria(query);
    const store = await this.repository.getDomainStore();
    const summaries = listEventSummaries(store);
    const results = searchEvents(summaries, criteria, sortBy);
    return results.map((summary) => ({
      id: summary.id,
      title: summary.title,
      city: summary.city,
      venue: summary.venue,
      startsAt: summary.date,
      status: summary.status,
      cheapestPriceCents: summary.cheapestPriceCents,
      seatsLeft: summary.availableSeats,
      tiers: summary.tiers.map((tier) => ({
        id: tier.id,
        name: tier.name,
        priceCents: tier.priceCents,
        capacity: tier.capacity,
        sold: tier.sold,
        seatsLeft: tier.availableSeats
      }))
    }));
  }

  async listEventsForOrganizer(userId) {
    const organizerId = requireUserId(userId);
    const events = (await this.repository.listEvents())
      .filter((event) => event.organizerId === organizerId);
    return Promise.all(events.map(async (event) =>
      toApiEvent(event, await this.repository.listTiersForEvent(event.id))
    ));
  }

  async getEvent(eventId, userId) {
    const event = await this.repository.getEvent(eventId);
    if (!event) {
      throw new DomainError('NOT_FOUND', 'Event not found.');
    }
    const viewerId = typeof userId === 'string' ? userId.trim() : null;
    if (event.status !== 'published' && event.organizerId !== viewerId) {
      throw new DomainError('NOT_FOUND', 'Event not found.');
    }
    return toApiEvent(event, await this.repository.listTiersForEvent(eventId));
  }

  async #ownedEvent(userId, eventId) {
    const event = await this.repository.getEvent(eventId);
    if (!event) {
      throw new DomainError('NOT_FOUND', 'Event not found.');
    }
    if (event.organizerId !== userId) {
      throw new DomainError('FORBIDDEN', 'You do not own this event.');
    }
    return event;
  }
}
