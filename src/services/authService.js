import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DomainError, validationError } from '../domain/errors.js';
import {
  hashPassword,
  isPasswordHash,
  isValidPassword,
  verifyPassword
} from '../lib/password.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';

export function normalizeEmail(email) {
  if (typeof email !== 'string') {
    throw validationError('A valid email address is required.');
  }
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
    throw validationError('A valid email address is required.');
  }
  return normalized;
}

function requireObject(input, label) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw validationError(`${label} must be a JSON object.`);
  }
}

function sameSecret(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }
  const leftDigest = createHash('sha256').update(left).digest();
  const rightDigest = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function invalidCredentials() {
  return new DomainError('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
}

export class AuthService {
  #organizerInviteCode;
  #staffInviteCode;
  #dummyPasswordHash = null;

  constructor({
    repository,
    tokenService,
    organizerInviteCode,
    staffInviteCode
  } = {}) {
    if (!repository || typeof repository.createUser !== 'function') {
      throw new TypeError('AuthService requires a user repository.');
    }
    if (!tokenService || typeof tokenService.sign !== 'function') {
      throw new TypeError('AuthService requires a token service.');
    }

    this.repository = repository;
    this.tokenService = tokenService;
    this.#organizerInviteCode =
      typeof organizerInviteCode === 'string' && organizerInviteCode.length > 0
        ? organizerInviteCode
        : null;
    this.#staffInviteCode =
      typeof staffInviteCode === 'string' && staffInviteCode.length > 0
        ? staffInviteCode
        : null;
  }

  async signup(input) {
    requireObject(input, 'Signup details');
    const email = normalizeEmail(input.email);
    if (!isValidPassword(input.password)) {
      throw validationError('Password must be at least 8 characters.');
    }

    const requestedRole = input.role ?? 'attendee';
    if (!['attendee', 'organizer', 'staff'].includes(requestedRole)) {
      throw new DomainError('FORBIDDEN', 'This role cannot be assigned through public signup.');
    }
    if (
      requestedRole === 'organizer' &&
      (!this.#organizerInviteCode ||
        typeof input.organizerInviteCode !== 'string' ||
        !sameSecret(input.organizerInviteCode, this.#organizerInviteCode))
    ) {
      throw new DomainError('FORBIDDEN', 'A valid organizer invitation is required.');
    }
    if (
      requestedRole === 'staff' &&
      (!this.#staffInviteCode ||
        typeof input.staffInviteCode !== 'string' ||
        !sameSecret(input.staffInviteCode, this.#staffInviteCode))
    ) {
      throw new DomainError('FORBIDDEN', 'A valid staff invitation is required.');
    }

    const passwordHash = await hashPassword(input.password);
    return this.repository.withTransaction(async (_store, transaction) => {
      if (requestedRole !== 'attendee' && !transaction.consumeInvite(requestedRole)) {
        const roleName = requestedRole === 'organizer' ? 'organizer' : 'staff';
        throw new DomainError(
          'FORBIDDEN',
          `The ${roleName} invitation has already been used.`
        );
      }

      const user = transaction.createUser({
        email,
        passwordHash,
        role: requestedRole
      });
      const token = this.tokenService.sign(user);
      return { token, user };
    });
  }

  async login(input) {
    requireObject(input, 'Login details');
    const email = normalizeEmail(input.email);
    if (!isValidPassword(input.password)) {
      throw validationError('Password must be at least 8 characters.');
    }
    if (input.role !== undefined && !['attendee', 'organizer', 'staff'].includes(input.role)) {
      throw validationError('A valid account role is required.');
    }

    const credentials = await this.repository.getUserCredentialsByEmail(email);
    const dummyHash = await this.#getDummyPasswordHash();
    const validStoredHash =
      credentials !== null && isPasswordHash(credentials.passwordHash);
    const hashToVerify = validStoredHash
      ? credentials.passwordHash
      : dummyHash;
    const passwordMatches = await verifyPassword(input.password, hashToVerify);

    if (!credentials || !validStoredHash || !passwordMatches) {
      throw invalidCredentials();
    }

    const user = await this.repository.getUserById(credentials.id);
    if (!user || (input.role !== undefined && user.role !== input.role)) {
      throw invalidCredentials();
    }
    return { token: this.tokenService.sign(user), user };
  }

  async getCurrentUser(userId) {
    if (typeof userId !== 'string' || userId.trim() === '') {
      throw new DomainError('UNAUTHENTICATED', 'Authentication is required.');
    }
    const user = await this.repository.getUserById(userId);
    if (!user) {
      throw new DomainError('UNAUTHENTICATED', 'Authentication is required.');
    }
    return user;
  }

  async #getDummyPasswordHash() {
    if (this.#dummyPasswordHash === null) {
      this.#dummyPasswordHash = await hashPassword(randomBytes(32).toString('hex'));
    }
    return this.#dummyPasswordHash;
  }
}
