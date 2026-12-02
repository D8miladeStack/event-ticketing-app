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
