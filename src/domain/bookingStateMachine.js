import { DomainError } from './errors.js';

export const BOOKING_STATES = Object.freeze([
  'pending',
  'paid',
  'cancelled',
  'refunded',
  'checked_in'
]);

export const TERMINAL_BOOKING_STATES = Object.freeze([
  'cancelled',
  'refunded',
  'checked_in'
]);

export const BOOKING_TRANSITIONS = Object.freeze([
  Object.freeze({ from: 'pending', to: 'paid' }),
  Object.freeze({ from: 'pending', to: 'cancelled' }),
  Object.freeze({ from: 'paid', to: 'checked_in' }),
  Object.freeze({ from: 'paid', to: 'refunded' }),
  Object.freeze({ from: 'paid', to: 'cancelled' })
]);

const transitions = new Map(BOOKING_STATES.map((state) => [state, new Set()]));
for (const { from, to } of BOOKING_TRANSITIONS) {
  transitions.get(from).add(to);
}

export function canTransition(from, to) {
  return transitions.get(from)?.has(to) ?? false;
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new DomainError(
      'INVALID_TRANSITION',
      `Booking cannot transition from "${String(from)}" to "${String(to)}".`
    );
  }
}
