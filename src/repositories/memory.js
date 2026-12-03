
import { createStore } from '../domain/inventory.js';
import { DomainError, validationError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { isPasswordHash } from '../lib/password.js';
import { WaitlistQueue } from '../domain/waitlistQueue.js';
import { SqliteAuthStore } from './sqliteAuthStore.js';

const databaseTransactionTails = new Map();

async function acquireDatabaseTransaction(databasePath) {
  const lockKey = process.platform === 'win32'
    ? databasePath.toLowerCase()
    : databasePath;
  const previousTransaction = databaseTransactionTails.get(lockKey) ?? Promise.resolve();
  let releaseTransaction;
  const currentTransaction = new Promise((resolve) => {
    releaseTransaction = resolve;
  });
  databaseTransactionTails.set(lockKey, currentTransaction);
  await previousTransaction;

  return () => {
    releaseTransaction();
    if (databaseTransactionTails.get(lockKey) === currentTransaction) {
      databaseTransactionTails.delete(lockKey);
    }
  };
}

export class MemoryRepository {
  #users = new Map();
  #userIdsByEmail = new Map();
  #consumedInvites = new Set();
  #revokedTokenIds = new Map();
  #ticketAdmissions = new Map();
  #staffEventAssignments = new Map();
  #authStore;

  constructor({ store = createStore(), authDatabasePath } = {}) {
    this.store = store;
    this.#authStore = authDatabasePath
      ? new SqliteAuthStore(authDatabasePath)
      : null;
    if (this.#authStore) {
      for (const user of this.#authStore.listUsers()) {
        this.#cacheUser(user);
      }
    }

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
    let releaseDatabaseTransaction = () => {};
    if (this.#authStore) {
      releaseDatabaseTransaction = await acquireDatabaseTransaction(this.#authStore.path);
    }

    try {
      const collections = {
        events: this.store.events,
        tiers: this.store.tiers,
        bookings: this.store.bookings,
        bookingsByReference: this.store.bookingsByReference,
        waitlists: this.store.waitlists,
        offers: this.store.offers,
        refundAttempts: this.store.refundAttempts,
        users: this.#users,
        userIdsByEmail: this.#userIdsByEmail
      };
      // Capture every collection and its nested data.
      const snapshot = structuredClone(this.store);
      const usersSnapshot = structuredClone(this.#users);
      const userIdsByEmailSnapshot = structuredClone(this.#userIdsByEmail);
      const consumedInvitesSnapshot = structuredClone(this.#consumedInvites);
      const revokedTokenIdsSnapshot = structuredClone(this.#revokedTokenIds);
      const ticketAdmissionsSnapshot = structuredClone(this.#ticketAdmissions);
      const staffAssignmentsSnapshot = structuredClone(this.#staffEventAssignments);

      try {
        const result = await callback(this.store, {
          createUser: (user) => this.#createUser(user),
          consumeInvite: (role) => this.#consumeInvite(role),
          revokeToken: (tokenId, expiresAt, now) =>
            this.#revokeToken(tokenId, expiresAt, now)
        });
        this.#authStore?.commit();
        return result;
      } catch (error) {
        let failure = error;
        try {
          this.#authStore?.rollback();
        } catch (rollbackError) {
          failure = new AggregateError(
            [error, rollbackError],
            'Repository transaction failed and an SQLite rollback also failed.'
          );
        }

        // Restore the original Maps without replacing their identities.
        this.store.events = collections.events;
        this.store.tiers = collections.tiers;
        this.store.bookings = collections.bookings;
        this.store.bookingsByReference = collections.bookingsByReference;
        this.store.waitlists = collections.waitlists;
        this.store.offers = collections.offers;
        this.store.refundAttempts = collections.refundAttempts;
        this.#users = collections.users;
        this.#userIdsByEmail = collections.userIdsByEmail;

        this.#restoreMap(collections.events, snapshot.events);
        this.#restoreMap(collections.tiers, snapshot.tiers);
        this.#restoreMap(collections.bookings, snapshot.bookings);
        this.#restoreMap(
          collections.bookingsByReference,
          snapshot.bookingsByReference
        );
        this.#restoreMap(collections.offers, snapshot.offers);
        this.#restoreMap(collections.refundAttempts, snapshot.refundAttempts);
        this.#restoreMap(collections.users, usersSnapshot);
        this.#restoreMap(collections.userIdsByEmail, userIdsByEmailSnapshot);
        this.#consumedInvites = consumedInvitesSnapshot;
        this.#revokedTokenIds = revokedTokenIdsSnapshot;
        this.#ticketAdmissions = ticketAdmissionsSnapshot;
        this.#staffEventAssignments = staffAssignmentsSnapshot;

        // structuredClone does not preserve custom class prototypes.
        // Reconstruct each linked-list queue in its original FIFO order.
        this.#restoreWaitlists(collections.waitlists, snapshot.waitlists);

        throw failure;
      }
    } finally {
      releaseDatabaseTransaction();
      releaseTransaction();
    }
  }

  async createUser(user) {
    return this.withTransaction(async (_store, transaction) =>
      transaction.createUser(user)
    );
  }

  async getUserById(userId) {
    const user = this.#authStore
      ? this.#authStore.findUserById(userId)
      : this.#users.get(userId);
    if (user) {
      this.#cacheUser(user);
    }
    return user ? this.#toUserProfile(user) : null;
  }

  async getUserByEmail(email) {
    const user = this.#findUserByEmail(email);
    return user ? this.#toUserProfile(user) : null;
  }

  async getUserCredentialsByEmail(email) {
    const user = this.#findUserByEmail(email);
    return user ? structuredClone(user) : null;
  }

  async revokeToken(tokenId, expiresAt, now) {
    return this.withTransaction(async (_store, transaction) =>
      transaction.revokeToken(tokenId, expiresAt, now)
    );
  }

  isTokenRevoked(tokenId, now) {
    if (this.#authStore) {
      return this.#authStore.isTokenRevoked(tokenId, now);
    }

    for (const [revokedTokenId, expiresAt] of this.#revokedTokenIds) {
      if (expiresAt <= now) {
        this.#revokedTokenIds.delete(revokedTokenId);
      }
    }
    return this.#revokedTokenIds.has(tokenId);
  }

  close() {
    this.#authStore?.close();
  }

  get databaseBackedTickets() {
    return this.#authStore !== null;
  }

  recordPaidTicket(booking) {
    if (this.#authStore) {
      this.#authStore.recordPaidTicket(booking.reference, booking.eventId);
      return;
    }
    if (this.#ticketAdmissions.has(booking.reference)) {
      throw new DomainError('INVALID_STATE', 'A ticket record already exists for this booking.');
    }
    this.#ticketAdmissions.set(booking.reference, {
      bookingReference: booking.reference,
      eventId: booking.eventId,
      status: 'paid',
      checkedInAt: null
    });
  }

  updateTicketStatus(reference, status) {
    if (this.#authStore) {
      return this.#authStore.updateTicketStatus(reference, status);
    }
    const admission = this.#ticketAdmissions.get(reference);
    if (!admission || admission.status !== 'paid') {
      return false;
    }
    admission.status = status;
    return true;
  }

  getTicketAdmission(reference) {
    if (this.#authStore) {
      return this.#authStore.findTicketAdmission(reference);
    }
    const admission = this.#ticketAdmissions.get(reference);
    return admission ? { ...admission } : null;
  }

  atomicCheckIn(reference, eventId, checkedInAt) {
    if (this.#authStore) {
      return this.#authStore.atomicCheckIn(reference, eventId, checkedInAt);
    }
    const admission = this.#ticketAdmissions.get(reference);
    if (
      !admission ||
      admission.eventId !== eventId ||
      admission.status !== 'paid' ||
      admission.checkedInAt !== null
    ) {
      return false;
    }
    admission.status = 'checked_in';
    admission.checkedInAt = checkedInAt;
    return true;
  }

  assignStaffToEvent(eventId, staffUserId, assignedBy, assignedAt) {
    if (this.#authStore) {
      this.#authStore.assignStaffToEvent(
        eventId,
        staffUserId,
        assignedBy,
        assignedAt
      );
      return;
    }
    let assignments = this.#staffEventAssignments.get(eventId);
    if (!assignments) {
      assignments = new Map();
      this.#staffEventAssignments.set(eventId, assignments);
    }
    assignments.set(staffUserId, { assignedBy, assignedAt });
  }

  isStaffAssignedToEvent(eventId, staffUserId) {
    if (this.#authStore) {
      return this.#authStore.isStaffAssignedToEvent(eventId, staffUserId);
    }
    return this.#staffEventAssignments.get(eventId)?.has(staffUserId) ?? false;
  }

  listAssignedEventIds(staffUserId) {
    if (this.#authStore) {
      return this.#authStore.listAssignedEventIds(staffUserId);
    }
    return Array.from(this.#staffEventAssignments)
      .filter(([, assignments]) => assignments.has(staffUserId))
      .map(([eventId]) => eventId);
  }

  #findUserByEmail(email) {
    const normalizedEmail = this.#normalizeEmail(email);
    if (this.#authStore) {
      const user = this.#authStore.findUserByEmail(normalizedEmail);
      if (user) {
        this.#cacheUser(user);
      }
      return user;
    }

    const userId = this.#userIdsByEmail.get(normalizedEmail);
    return userId === undefined ? null : this.#users.get(userId) ?? null;
  }

  #createUser(input) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw validationError('User details must be an object.');
    }
    if (Object.hasOwn(input, 'password')) {
      throw validationError('Plaintext passwords cannot be stored.');
    }
    if (!isPasswordHash(input.passwordHash)) {
      throw validationError('A password hash is required.');
    }
    if (!['attendee', 'organizer', 'staff'].includes(input.role)) {
      throw validationError('User role is invalid.');
    }

    const email = this.#normalizeEmail(input.email);
    if (
      this.#userIdsByEmail.has(email) ||
      (this.#authStore && this.#authStore.findUserByEmail(email))
    ) {
      throw new DomainError(
        'EMAIL_TAKEN',
        'An account with this email already exists.'
      );
    }

    const user = {
      id: newId(this.#users),
      email,
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: new Date().toISOString()
    };
    if (this.#authStore && !this.#authStore.insertUser(user)) {
      throw new DomainError(
        'EMAIL_TAKEN',
        'An account with this email already exists.'
      );
    }
    this.#users.set(user.id, user);
    this.#userIdsByEmail.set(email, user.id);
    return this.#toUserProfile(user);
  }

  #consumeInvite(role) {
    if (!['organizer', 'staff'].includes(role)) {
      throw validationError('Invitation role is invalid.');
    }
    if (this.#consumedInvites.has(role)) {
      return false;
    }
    this.#consumedInvites.add(role);
    return true;
  }

  #revokeToken(tokenId, expiresAt, now) {
    if (
      typeof tokenId !== 'string' ||
      !Number.isSafeInteger(expiresAt) ||
      !Number.isSafeInteger(now)
    ) {
      throw validationError('Token revocation details are invalid.');
    }
    if (this.#authStore) {
      this.#authStore.revokeToken(tokenId, expiresAt, now);
      return;
    }
    this.#revokedTokenIds.set(tokenId, expiresAt);
  }

  #cacheUser(user) {
    this.#users.set(user.id, user);
    this.#userIdsByEmail.set(user.email, user.id);
  }

  #normalizeEmail(email) {
    if (typeof email !== 'string' || email.trim() === '') {
      throw validationError('Email is required.');
    }
    return email.trim().toLowerCase();
  }

  #toUserProfile(user) {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt
    };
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
