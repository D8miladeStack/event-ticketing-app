import { resolve } from 'node:path';

const DEFAULT_BOOKING_HOLD_MS = 15 * 60 * 1000;
const DEFAULT_WAITLIST_OFFER_MS = 15 * 60 * 1000;

export function parsePort(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) {
    return 3000;
  }

  const port = Number(value.trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535
    ? port
    : 3000;
}

function parseDuration(value, fallback, name) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.trim() === '') {
    if (typeof value === 'string') return fallback;
    throw new RangeError(`${name} must be a non-negative whole number of milliseconds.`);
  }
  if (!/^\d+$/.test(value.trim())) {
    throw new RangeError(`${name} must be a non-negative whole number of milliseconds.`);
  }
  const duration = Number(value.trim());
  if (!Number.isSafeInteger(duration)) {
    throw new RangeError(`${name} must be a non-negative whole number of milliseconds.`);
  }
  return duration;
}

export function getConfig(environment = process.env) {
  const host = typeof environment.HOST === 'string' && environment.HOST.trim() !== ''
    ? environment.HOST.trim()
    : 'localhost';
  const authDatabasePath =
    typeof environment.AUTH_DATABASE_PATH === 'string' &&
    environment.AUTH_DATABASE_PATH.trim() !== ''
      ? environment.AUTH_DATABASE_PATH.trim()
      : resolve(process.cwd(), 'data', 'build7-auth.sqlite');
  return {
    port: parsePort(environment.PORT),
    host,
    secureCookies: environment.SECURE_COOKIES === 'true',
    jwtSecret: environment.JWT_SECRET,
    ticketSigningSecret: environment.TICKET_SIGNING_SECRET,
    organizerInviteCode: environment.ORGANIZER_INVITE_CODE,
    staffInviteCode: environment.STAFF_INVITE_CODE,
    authDatabasePath,
    bookingHoldMs: parseDuration(
      environment.BOOKING_HOLD_MS,
      DEFAULT_BOOKING_HOLD_MS,
      'BOOKING_HOLD_MS'
    ),
    waitlistOfferMs: parseDuration(
      environment.WAITLIST_OFFER_MS,
      DEFAULT_WAITLIST_OFFER_MS,
      'WAITLIST_OFFER_MS'
    )
  };
}

export const config = Object.freeze(getConfig());
