import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

const TOKEN_MAX_LENGTH = 2048;
const SIGNATURE_LENGTH = 32;
const REFERENCE_PATTERN = /^TKT-[A-Z0-9]{8}$/;

function invalidTicket() {
  return new DomainError('INVALID', 'Ticket code is invalid.');
}

function encode(value) {
  return Buffer.from(value).toString('base64url');
}

function decodeCanonical(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64url');
  return decoded.toString('base64url') === value ? decoded : null;
}

export class TicketTokenService {
  #secret;
  #clock;

  constructor({ secret, loginSecret, clock = () => Date.now() } = {}) {
    if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
      throw new TypeError('TICKET_SIGNING_SECRET must contain at least 32 bytes.');
    }
    if (typeof loginSecret === 'string' && secret === loginSecret) {
      throw new TypeError('TICKET_SIGNING_SECRET must differ from JWT_SECRET.');
    }
    if (typeof clock !== 'function') {
      throw new TypeError('Ticket token clock must be a function.');
    }
    this.#secret = secret;
    this.#clock = clock;
  }

  sign(bookingReference) {
    if (
      typeof bookingReference !== 'string' ||
      !REFERENCE_PATTERN.test(bookingReference)
    ) {
      throw new TypeError('A valid booking reference is required for a ticket token.');
    }
    const now = this.#clock();
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new TypeError('Ticket token clock must return non-negative milliseconds.');
    }

    const payload = encode(JSON.stringify({
      bookingReference,
      issuedAt: Math.floor(now / 1000)
    }));
    const signature = createHmac('sha256', this.#secret)
      .update(payload)
      .digest('base64url');
    return `${payload}.${signature}`;
  }

  verify(token) {
    if (typeof token !== 'string' || token.length > TOKEN_MAX_LENGTH) {
      throw invalidTicket();
    }
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw invalidTicket();
    }
    const [encodedPayload, encodedSignature] = parts;
    const suppliedSignature = decodeCanonical(encodedSignature);
    if (suppliedSignature === null || suppliedSignature.length !== SIGNATURE_LENGTH) {
      throw invalidTicket();
    }

    const expectedSignature = createHmac('sha256', this.#secret)
      .update(encodedPayload)
      .digest();
    if (!timingSafeEqual(suppliedSignature, expectedSignature)) {
      throw invalidTicket();
    }

    const payloadBuffer = decodeCanonical(encodedPayload);
    if (payloadBuffer === null) {
      throw invalidTicket();
    }
    let payload;
    try {
      payload = JSON.parse(payloadBuffer.toString('utf8'));
    } catch {
      throw invalidTicket();
    }
    const now = this.#clock();
    if (
      payload === null ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      Object.keys(payload).length !== 2 ||
      !Object.hasOwn(payload, 'bookingReference') ||
      !Object.hasOwn(payload, 'issuedAt') ||
      typeof payload.bookingReference !== 'string' ||
      !REFERENCE_PATTERN.test(payload.bookingReference) ||
      !Number.isSafeInteger(payload.issuedAt) ||
      payload.issuedAt < 0 ||
      !Number.isSafeInteger(now) ||
      payload.issuedAt > Math.floor(now / 1000) + 60
    ) {
      throw invalidTicket();
    }
    return payload;
  }
}
