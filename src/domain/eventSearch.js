import { validationError } from './errors.js';
import { parseIsoDate } from './dates.js';
import { mergeSort } from './sorting.js';

function assertSummaries(summaries) {
  if (!Array.isArray(summaries)) {
    throw validationError('Event summaries must be an array.');
  }
  for (const summary of summaries) {
    if (
      summary === null ||
      typeof summary !== 'object' ||
      typeof summary.id !== 'string' ||
      typeof summary.title !== 'string' ||
      typeof summary.city !== 'string' ||
      typeof summary.venue !== 'string' ||
      typeof summary.date !== 'string' ||
      !Number.isSafeInteger(summary.availableSeats) ||
      summary.availableSeats < 0 ||
      (summary.tiers !== undefined && !Array.isArray(summary.tiers))
    ) {
      throw validationError('An event summary has an invalid structure.');
    }
  }
}

function eventDate(summary) {
  return parseIsoDate(summary.date, 'Event date');
}

function eventPrice(summary) {
  if (Array.isArray(summary.tiers)) {
    let cheapestPrice = null;
    for (const tier of summary.tiers) {
      if (
        tier === null ||
        typeof tier !== 'object' ||
        !Number.isSafeInteger(tier.priceCents) ||
        tier.priceCents < 0
      ) {
        throw validationError('A ticket tier has an invalid price.');
      }
      if (cheapestPrice === null || tier.priceCents < cheapestPrice) {
        cheapestPrice = tier.priceCents;
      }
    }
    return cheapestPrice;
  }
  if (summary.cheapestPriceCents === null || summary.cheapestPriceCents === undefined) {
    return null;
  }
  if (
    !Number.isSafeInteger(summary.cheapestPriceCents) ||
    summary.cheapestPriceCents < 0
  ) {
    throw validationError('An event has an invalid cheapest ticket price.');
  }
  return summary.cheapestPriceCents;
}

function validateCriteria(criteria) {
  if (criteria === null || typeof criteria !== 'object' || Array.isArray(criteria)) {
    throw validationError('Search criteria must be an object.');
  }

  if (criteria.q !== undefined && typeof criteria.q !== 'string') {
    throw validationError('Search text must be a string.');
  }
  if (criteria.city !== undefined && typeof criteria.city !== 'string') {
    throw validationError('City must be a string.');
  }
  const from = criteria.from === undefined
    ? null
    : parseIsoDate(criteria.from, 'Start date');
  const to = criteria.to === undefined
    ? null
    : parseIsoDate(criteria.to, 'End date', true);
  if (from !== null && to !== null && from > to) {
    throw validationError('Start date must not be after end date.');
  }

  if (
    criteria.maxPriceCents !== undefined &&
    (!Number.isSafeInteger(criteria.maxPriceCents) || criteria.maxPriceCents < 0)
  ) {
    throw validationError('Maximum price must be a non-negative whole number of cents.');
  }
  if (
    criteria.onlyAvailable !== undefined &&
    typeof criteria.onlyAvailable !== 'boolean'
  ) {
    throw validationError('onlyAvailable must be a boolean.');
  }

  return { from, to };
}

export function filterEvents(summaries, criteria = {}) {
  assertSummaries(summaries);
  const { from, to } = validateCriteria(criteria);
  const query = criteria.q?.trim().toLowerCase() ?? '';
  const city = criteria.city?.trim().toLowerCase() ?? '';

  return summaries.filter((summary) => {
    if (
      query &&
      !summary.title.toLowerCase().includes(query) &&
      !summary.venue.toLowerCase().includes(query) &&
      !(summary.category ?? '').toLowerCase().includes(query) &&
      !(summary.description ?? '').toLowerCase().includes(query)
    ) {
      return false;
    }
    if (city && summary.city.toLowerCase() !== city) {
      return false;
    }

    if (from !== null || to !== null) {
      const date = eventDate(summary);
      if (from !== null && date < from) {
        return false;
      }
      if (to !== null && date > to) {
        return false;
      }
    }

    if (criteria.maxPriceCents !== undefined) {
      const price = eventPrice(summary);
      if (price === null || price > criteria.maxPriceCents) {
        return false;
      }
    }

    if (criteria.onlyAvailable === true && summary.availableSeats <= 0) {
      return false;
    }
    return true;
  });
}

function compareTitleAndId(left, right) {
  return left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
}

export function sortEvents(summaries, sortBy) {
  assertSummaries(summaries);
  if (!['date', 'price', 'availability'].includes(sortBy)) {
    throw validationError('Sort option must be date, price, or availability.');
  }

  return mergeSort(summaries, (left, right) => {
    let order = 0;
    if (sortBy === 'date') {
      eventDate(left);
      eventDate(right);
      order = left.date.slice(0, 10).localeCompare(right.date.slice(0, 10));
    } else if (sortBy === 'price') {
      const leftPrice = eventPrice(left);
      const rightPrice = eventPrice(right);
      if (leftPrice === null && rightPrice !== null) {
        order = 1;
      } else if (leftPrice !== null && rightPrice === null) {
        order = -1;
      } else if (leftPrice !== null && rightPrice !== null) {
        order = leftPrice - rightPrice;
      }
    } else {
      order = right.availableSeats - left.availableSeats;
    }
    return order || compareTitleAndId(left, right);
  });
}

export function searchEvents(summaries, criteria = {}, sortBy = 'date') {
  return sortEvents(filterEvents(summaries, criteria), sortBy);
}
