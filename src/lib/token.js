import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

const TOKEN_ALGORITHM = 'HS256';
const TOKEN_TYPE = 'JWT';
const MAX_TOKEN_LENGTH = 8192;
const USER_ROLES = new Set(['attendee', 'organizer', 'staff']);

function unauthenticated() {
  return new DomainError('UNAUTHENTICATED', 'Authentication token is invalid or expired.');
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeSegment(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    return null;
  }
  const decoded = Buffer.from(segment, 'base64url');
  return decoded.toString('base64url') === segment ? decoded : null;
}

function parseJsonSegment(segment) {
  const decoded = decodeSegment(segment);
  if (decoded === null) {
    return null;
  }
  try {
    const value = JSON.parse(decoded.toString('utf8'));
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

export class TokenService {
  #secret;
  #expiresInSeconds;
  #clock;
  #revokedTokenIds = new Map();
  #revocationStore;

  constructor({
    secret,
    expiresInSeconds = 60 * 60,
    clock = () => Math.floor(Date.now() / 1000),
    revocationStore
  } = {}) {
    if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
      throw new TypeError('JWT_SECRET must be a string of at least 32 bytes.');
    }
    if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1) {
      throw new TypeError('Token lifetime must be a positive whole number of seconds.');
    }
    if (typeof clock !== 'function') {
      throw new TypeError('Token clock must be a function.');
    }
    if (
      revocationStore !== undefined &&
      (
        typeof revocationStore.isTokenRevoked !== 'function' ||
        typeof revocationStore.revokeToken !== 'function'
      )
    ) {
      throw new TypeError('Token revocation store must support lookup and revocation.');
    }

    this.#secret = secret;
    this.#expiresInSeconds = expiresInSeconds;
    this.#clock = clock;
    this.#revocationStore = revocationStore ?? null;
  }

  sign(user) {
    if (
      user === null ||
      typeof user !== 'object' ||
      typeof user.id !== 'string' ||
      user.id.trim() === '' ||
      !USER_ROLES.has(user.role)
    ) {
      throw new TypeError('A user ID and valid role are required to issue a token.');
    }

    const issuedAt = this.#clock();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
      throw new TypeError('Token clock must return a non-negative whole number of seconds.');
    }

    const header = encodeJson({ alg: TOKEN_ALGORITHM, typ: TOKEN_TYPE });
    const payload = encodeJson({
      sub: user.id,
      role: user.role,
      iat: issuedAt,
      exp: issuedAt + this.#expiresInSeconds,
      jti: randomUUID()
    });
    const signingInput = `${header}.${payload}`;
    const signature = createHmac('sha256', this.#secret)
      .update(signingInput)
      .digest('base64url');

    return `${signingInput}.${signature}`;
  }

  verify(token) {
    if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
      throw unauthenticated();
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      throw unauthenticated();
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = parseJsonSegment(encodedHeader);
    if (header === null || header.alg !== TOKEN_ALGORITHM || header.typ !== TOKEN_TYPE) {
      throw unauthenticated();
    }

    const suppliedSignature = decodeSegment(encodedSignature);
    if (suppliedSignature === null || suppliedSignature.length !== 32) {
      throw unauthenticated();
    }

    const expectedSignature = createHmac('sha256', this.#secret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest();
    if (!timingSafeEqual(suppliedSignature, expectedSignature)) {
      throw unauthenticated();
    }

    const payload = parseJsonSegment(encodedPayload);
    const now = this.#clock();
    if (
      payload === null ||
      !Number.isSafeInteger(now) ||
      typeof payload.sub !== 'string' ||
      payload.sub.trim() === '' ||
      !USER_ROLES.has(payload.role) ||
      !Number.isSafeInteger(payload.iat) ||
      !Number.isSafeInteger(payload.exp) ||
      typeof payload.jti !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.jti) ||
      payload.iat < 0 ||
      payload.exp <= payload.iat ||
      payload.exp <= now ||
      payload.iat > now + 60
    ) {
      throw unauthenticated();
    }

    const revoked = this.#revocationStore
      ? this.#revocationStore.isTokenRevoked(payload.jti, now)
      : this.#isTokenRevoked(payload.jti, now);
    if (revoked) {
      throw unauthenticated();
    }

    return {
      userId: payload.sub,
      role: payload.role,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
      tokenId: payload.jti
    };
  }

  async revoke(token) {
    const claims = this.verify(token);
    if (this.#revocationStore) {
      await this.#revocationStore.revokeToken(
        claims.tokenId,
        claims.expiresAt,
        this.#clock()
      );
      return;
    }
    this.#revokedTokenIds.set(claims.tokenId, claims.expiresAt);
  }

  #isTokenRevoked(tokenId, now) {
    this.#pruneRevokedTokens(now);
    return this.#revokedTokenIds.has(tokenId);
  }

  #pruneRevokedTokens(now) {
    for (const [tokenId, expiresAt] of this.#revokedTokenIds) {
      if (expiresAt <= now) {
        this.#revokedTokenIds.delete(tokenId);
      }
    }
  }
}
