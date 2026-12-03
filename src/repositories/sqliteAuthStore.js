import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const USER_COLUMNS = 'id, email, password_hash, role, created_at';

export class SqliteAuthStore {
  #database;
  #transactionOpen = false;
  #closed = false;

  constructor(databasePath) {
    if (typeof databasePath !== 'string' || databasePath.trim() === '') {
      throw new TypeError('An SQLite database path is required.');
    }

    this.path = databasePath === ':memory:'
      ? databasePath
      : resolve(databasePath);

    if (this.path !== ':memory:') {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    }

    this.#database = new DatabaseSync(this.path);
    this.#database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    if (this.path !== ':memory:') {
      this.#database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      if (process.platform !== 'win32') {
        chmodSync(this.path, 0o600);
      }
    }
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS auth_users (
        id TEXT PRIMARY KEY NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('attendee', 'organizer', 'staff')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS revoked_tokens (
        token_id TEXT PRIMARY KEY NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS revoked_tokens_expiry
        ON revoked_tokens (expires_at);
      CREATE TABLE IF NOT EXISTS ticket_admissions (
        booking_reference TEXT PRIMARY KEY NOT NULL,
        event_id TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK (status IN ('paid', 'cancelled', 'refunded', 'checked_in')),
        checked_in_at TEXT,
        CHECK (
          (status = 'checked_in' AND checked_in_at IS NOT NULL) OR
          (status != 'checked_in' AND checked_in_at IS NULL)
        )
      );
      CREATE TABLE IF NOT EXISTS staff_event_assignments (
        event_id TEXT NOT NULL,
        staff_user_id TEXT NOT NULL,
        assigned_by TEXT NOT NULL,
        assigned_at TEXT NOT NULL,
        PRIMARY KEY (event_id, staff_user_id)
      );
      CREATE INDEX IF NOT EXISTS staff_assignments_user
        ON staff_event_assignments (staff_user_id, event_id);
    `);
  }

  beginTransaction() {
    if (!this.#transactionOpen) {
      this.#database.exec('BEGIN IMMEDIATE');
      this.#transactionOpen = true;
    }
  }

  commit() {
    if (this.#transactionOpen) {
      this.#database.exec('COMMIT');
      this.#transactionOpen = false;
    }
  }

  rollback() {
    if (this.#transactionOpen) {
      try {
        this.#database.exec('ROLLBACK');
      } finally {
        this.#transactionOpen = false;
      }
    }
  }

  listUsers() {
    return this.#database.prepare(
      `SELECT ${USER_COLUMNS} FROM auth_users`
    ).all().map((row) => this.#mapUser(row));
  }

  findUserById(userId) {
    const row = this.#database.prepare(
      `SELECT ${USER_COLUMNS} FROM auth_users WHERE id = ?`
    ).get(userId);
    return row ? this.#mapUser(row) : null;
  }

  findUserByEmail(email) {
    const row = this.#database.prepare(
      `SELECT ${USER_COLUMNS} FROM auth_users WHERE email = ?`
    ).get(email);
    return row ? this.#mapUser(row) : null;
  }

  insertUser(user) {
    this.beginTransaction();
    try {
      this.#database.prepare(`
        INSERT INTO auth_users (id, email, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        user.id,
        user.email,
        user.passwordHash,
        user.role,
        user.createdAt
      );
      return true;
    } catch (error) {
      if (
        error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE' &&
        error.message.includes('auth_users.email')
      ) {
        return false;
      }
      throw error;
    }
  }

  isTokenRevoked(tokenId, now) {
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM revoked_tokens
      WHERE token_id = ? AND expires_at > ?
    `).get(tokenId, now));
  }

  revokeToken(tokenId, expiresAt, now) {
    this.beginTransaction();
    this.#database.prepare(
      'DELETE FROM revoked_tokens WHERE expires_at <= ?'
    ).run(now);
    this.#database.prepare(`
      INSERT OR REPLACE INTO revoked_tokens (token_id, expires_at)
      VALUES (?, ?)
    `).run(tokenId, expiresAt);
  }

  recordPaidTicket(bookingReference, eventId) {
    this.beginTransaction();
    this.#database.prepare(`
      INSERT INTO ticket_admissions (booking_reference, event_id, status)
      VALUES (?, ?, 'paid')
    `).run(bookingReference, eventId);
  }

  updateTicketStatus(bookingReference, status) {
    if (!['cancelled', 'refunded'].includes(status)) {
      throw new TypeError('Ticket status must be cancelled or refunded.');
    }
    this.beginTransaction();
    return Number(this.#database.prepare(`
      UPDATE ticket_admissions
      SET status = ?
      WHERE booking_reference = ? AND status = 'paid'
    `).run(status, bookingReference).changes) === 1;
  }

  findTicketAdmission(bookingReference) {
    const row = this.#database.prepare(`
      SELECT booking_reference, event_id, status, checked_in_at
      FROM ticket_admissions
      WHERE booking_reference = ?
    `).get(bookingReference);
    return row ? {
      bookingReference: row.booking_reference,
      eventId: row.event_id,
      status: row.status,
      checkedInAt: row.checked_in_at
    } : null;
  }

  atomicCheckIn(bookingReference, eventId, checkedInAt) {
    this.beginTransaction();
    return Number(this.#database.prepare(`
      UPDATE ticket_admissions
      SET status = 'checked_in', checked_in_at = ?
      WHERE booking_reference = ?
        AND event_id = ?
        AND status = 'paid'
        AND checked_in_at IS NULL
    `).run(checkedInAt, bookingReference, eventId).changes) === 1;
  }

  assignStaffToEvent(eventId, staffUserId, assignedBy, assignedAt) {
    this.beginTransaction();
    this.#database.prepare(`
      INSERT INTO staff_event_assignments
        (event_id, staff_user_id, assigned_by, assigned_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT (event_id, staff_user_id) DO UPDATE SET
        assigned_by = excluded.assigned_by,
        assigned_at = excluded.assigned_at
    `).run(eventId, staffUserId, assignedBy, assignedAt);
  }

  isStaffAssignedToEvent(eventId, staffUserId) {
    return Boolean(this.#database.prepare(`
      SELECT 1 FROM staff_event_assignments
      WHERE event_id = ? AND staff_user_id = ?
    `).get(eventId, staffUserId));
  }

  listAssignedEventIds(staffUserId) {
    return this.#database.prepare(`
      SELECT event_id FROM staff_event_assignments
      WHERE staff_user_id = ?
      ORDER BY assigned_at, event_id
    `).all(staffUserId).map((row) => row.event_id);
  }

  close() {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.rollback();
    this.#database.close();
  }

  #mapUser(row) {
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at
    };
  }
}
