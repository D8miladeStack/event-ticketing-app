import { DomainError, validationError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toMilliseconds(value, label) {
  let milliseconds;
  if (typeof value === 'number') {
    milliseconds = value;
  } else if (value instanceof Date) {
    milliseconds = value.getTime();
  } else if (typeof value === 'string') {
    milliseconds = Date.parse(value);
  } else {
    milliseconds = Number.NaN;
  }
  if (!Number.isSafeInteger(milliseconds) || !Number.isFinite(milliseconds)) {
    throw validationError(`${label} must be a valid date.`);
  }
  return milliseconds;
}

export function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw validationError('amountCents must be a non-negative whole number.');
  }
  const startsAtMs = toMilliseconds(startsAt, 'Event start time');
  const nowMs = toMilliseconds(now, 'Current time');

  if (nowMs >= startsAtMs) {
    throw new DomainError('EVENT_STARTED', 'The event has already started.');
  }

  const remainingMs = startsAtMs - nowMs;
  let refundPercent = 0;
  if (remainingMs >= 7 * DAY_MS) {
    refundPercent = 100;
  } else if (remainingMs >= 2 * DAY_MS) {
    refundPercent = 50;
  }

  const refundCents = Math.floor(amountCents * refundPercent / 100);
  return {
    refundCents,
    refundPercent,
    amountCents
  };
}
