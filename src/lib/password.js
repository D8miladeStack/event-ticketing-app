import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { validationError } from '../domain/errors.js';

const scrypt = promisify(scryptCallback);
const SALT_LENGTH = 16;
const KEY_LENGTH = 64;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;
const HASH_PATTERN = new RegExp(
  `^scrypt\\$${SCRYPT_COST}\\$${SCRYPT_BLOCK_SIZE}\\$${SCRYPT_PARALLELIZATION}\\$([0-9a-f]{${SALT_LENGTH * 2}})\\$([0-9a-f]{${KEY_LENGTH * 2}})$`
);

export function isValidPassword(password) {
  return typeof password === 'string' && Array.from(password).length >= 8;
}

function scryptOptions() {
  return {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
    maxmem: SCRYPT_MAX_MEMORY
  };
}

export function isPasswordHash(encodedHash) {
  return typeof encodedHash === 'string' && HASH_PATTERN.test(encodedHash);
}

export async function hashPassword(password) {
  if (!isValidPassword(password)) {
    throw validationError('Password must be at least 8 characters.');
  }

  const salt = randomBytes(SALT_LENGTH);
  const derivedKey = await scrypt(
    password,
    salt,
    KEY_LENGTH,
    scryptOptions()
  );
  return [
    'scrypt',
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELIZATION,
    salt.toString('hex'),
    derivedKey.toString('hex')
  ].join('$');
}

export async function verifyPassword(password, encodedHash) {
  if (!isValidPassword(password) || !isPasswordHash(encodedHash)) {
    return false;
  }

  const match = HASH_PATTERN.exec(encodedHash);
  const salt = Buffer.from(match[1], 'hex');
  const expectedKey = Buffer.from(match[2], 'hex');
  const actualKey = await scrypt(
    password,
    salt,
    KEY_LENGTH,
    scryptOptions()
  );
  return timingSafeEqual(actualKey, expectedKey);
}
