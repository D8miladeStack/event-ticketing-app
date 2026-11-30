import { randomInt, randomUUID } from 'node:crypto';

const REFERENCE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function newId(existing = new Map()) {
  let id;
  do {
    id = randomUUID();
  } while (existing.has(id));
  return id;
}

export function newReference() {
  let suffix = '';
  for (let index = 0; index < 8; index++) {
    suffix += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  }
  return `TKT-${suffix}`;
}
