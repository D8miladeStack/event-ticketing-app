import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import {
  assertTransition,
  BOOKING_STATES,
  BOOKING_TRANSITIONS,
  canTransition,
  TERMINAL_BOOKING_STATES
} from '../src/domain/bookingStateMachine.js';
import { DomainError } from '../src/domain/errors.js';
import { Router } from '../src/http/router.js';
import { getConfig, parsePort } from '../src/config.js';
import { startServer } from '../src/server.js';

const permittedTransitions = [
  ['pending', 'paid'],
  ['pending', 'cancelled'],
  ['paid', 'checked_in'],
  ['paid', 'refunded'],
  ['paid', 'cancelled']
];

test('booking state machine permits every specified transition', () => {
  assert.deepStrictEqual(
    BOOKING_TRANSITIONS.map(({ from, to }) => [from, to]),
    permittedTransitions
  );
  for (const [from, to] of permittedTransitions) {
    assert.strictEqual(canTransition(from, to), true, `${from} -> ${to}`);
    assert.doesNotThrow(() => assertTransition(from, to));
  }
});

test('booking state machine rejects every other transition between known states', () => {
  for (const from of BOOKING_STATES) {
    for (const to of BOOKING_STATES) {
      const permitted = permittedTransitions.some(
        ([allowedFrom, allowedTo]) => from === allowedFrom && to === allowedTo
      );
      assert.strictEqual(canTransition(from, to), permitted, `${from} -> ${to}`);
      if (!permitted) {
        assert.throws(
          () => assertTransition(from, to),
          (error) => error instanceof DomainError &&
            error.code === 'INVALID_TRANSITION'
        );
      }
    }
  }
});

test('booking state machine terminal states have no outgoing transitions', () => {
  assert.deepStrictEqual(TERMINAL_BOOKING_STATES, [
    'cancelled',
    'refunded',
    'checked_in'
  ]);
  for (const from of TERMINAL_BOOKING_STATES) {
    for (const to of BOOKING_STATES) {
      assert.strictEqual(canTransition(from, to), false, `${from} -> ${to}`);
      assert.throws(
        () => assertTransition(from, to),
        (error) => error instanceof DomainError &&
          error.code === 'INVALID_TRANSITION'
      );
    }
  }
});

test('booking state machine safely rejects invalid state names', () => {
  for (const [from, to] of [
    ['unknown', 'paid'],
    ['__proto__', 'pending'],
    ['pending', 'unknown'],
    [null, 'pending'],
    ['pending', null]
  ]) {
    assert.strictEqual(canTransition(from, to), false);
    assert.throws(
      () => assertTransition(from, to),
      (error) => error instanceof DomainError &&
        error.code === 'INVALID_TRANSITION'
    );
  }
});

test('router matches methods and paths without conflating routes', () => {
  const router = new Router();
  const getHandler = () => {};
  const postHandler = () => {};
  router.register('get', '/api/events', getHandler);
  router.register('POST', '/api/events', postHandler);

  assert.strictEqual(router.match('GET', '/api/events').handler, getHandler);
  assert.strictEqual(router.match('POST', '/api/events').handler, postHandler);
  assert.strictEqual(router.match('DELETE', '/api/events'), null);
  assert.strictEqual(router.match('GET', '/api/event'), null);
});

test('router extracts and decodes path parameters', () => {
  const router = new Router();
  const handler = () => {};
  router.register('GET', '/api/events/:id/tickets/:ticket_id', handler);

  const result = router.match('GET', '/api/events/event%201/tickets/tier-2');
  assert.strictEqual(result.handler, handler);
  assert.deepStrictEqual(result.params, {
    id: 'event 1',
    ticket_id: 'tier-2'
  });
  assert.strictEqual(router.match('GET', '/api/events/%E0%A4%A/tickets/x'), null);
});

test('HTTP route handlers receive matched path parameters', async (t) => {
  const router = new Router();
  router.register('GET', '/api/events/:id', ({ response, params }) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ eventId: params.id }));
  });
  const baseUrl = await listen(t, { router });
  const response = await fetch(`${baseUrl}/api/events/event-123`);

  assert.strictEqual(response.status, 200);
  assert.deepStrictEqual(await response.json(), { eventId: 'event-123' });
});

test('router reports unmatched paths and detects registered paths for 405 handling', () => {
  const router = new Router();
  router.register('GET', '/api/events/:id', () => {});

  assert.strictEqual(router.match('GET', '/api/events'), null);
  assert.strictEqual(router.match('GET', '/api/other/123'), null);
  assert.strictEqual(router.hasPath('/api/events/123'), true);
  assert.strictEqual(router.hasPath('/api/other/123'), false);
});

async function listen(t, app) {
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    logger: () => {},
    appOptions: app ?? {}
  });

  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  return `http://127.0.0.1:${server.address().port}`;
}

test('HTTP server starts and GET /health returns the required JSON', async (t) => {
  const baseUrl = await listen(t);
  const response = await fetch(`${baseUrl}/health`);

  assert.strictEqual(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.deepStrictEqual(await response.json(), { status: 'ok' });
});

test('HTTP application returns a consistent JSON error for malformed JSON', async (t) => {
  const baseUrl = await listen(t);
  const response = await fetch(`${baseUrl}/api/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"title":'
  });

  assert.strictEqual(response.status, 400);
  assert.deepStrictEqual(await response.json(), {
    error: {
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body.'
    }
  });
});

test('HTTP application rejects oversized JSON bodies with a structured error', async (t) => {
  const baseUrl = await listen(t);
  const response = await fetch(`${baseUrl}/api/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: 'x'.repeat(1024 * 1024 + 1) })
  });

  assert.strictEqual(response.status, 413);
  assert.deepStrictEqual(await response.json(), {
    error: {
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large.'
    }
  });
});

test('unknown API routes return JSON 404 responses', async (t) => {
  const baseUrl = await listen(t);
  const response = await fetch(`${baseUrl}/api/not-implemented`);

  assert.strictEqual(response.status, 404);
  assert.deepStrictEqual(await response.json(), {
    error: {
      code: 'NOT_FOUND',
      message: 'API route not found.'
    }
  });
});

test('HTTP application rejects unsupported methods and hides unexpected error details', async (t) => {
  const router = new Router();
  router.register('GET', '/api/failure', () => {
    throw new Error('private database detail');
  });
  const baseUrl = await listen(t, { router });

  const unsupportedResponse = await fetch(`${baseUrl}/health`, { method: 'POST' });
  assert.strictEqual(unsupportedResponse.status, 405);
  assert.deepStrictEqual(await unsupportedResponse.json(), {
    error: {
      code: 'METHOD_NOT_ALLOWED',
      message: 'Method not allowed.'
    }
  });

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const failureResponse = await fetch(`${baseUrl}/api/failure`);
    const failureBody = await failureResponse.text();
    assert.strictEqual(failureResponse.status, 500);
    assert.deepStrictEqual(JSON.parse(failureBody), {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error.'
      }
    });
    assert.strictEqual(failureBody.includes('private database detail'), false);
    assert.strictEqual(failureBody.includes('stack'), false);
  } finally {
    console.error = originalConsoleError;
  }
});

test('HTTP application serves public files and blocks traversal outside public', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'event-ticketing-static-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const publicDir = join(directory, 'public');
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, 'hello.txt'), 'public content');
  writeFileSync(join(directory, 'secret.txt'), 'private content');
  const baseUrl = await listen(t, { publicDir });

  const fileResponse = await fetch(`${baseUrl}/hello.txt`);
  assert.strictEqual(fileResponse.status, 200);
  assert.strictEqual(await fileResponse.text(), 'public content');

  const traversalResponse = await fetch(`${baseUrl}/%2e%2e%2fsecret.txt`);
  assert.strictEqual(traversalResponse.status, 404);
  assert.strictEqual(
    (await traversalResponse.text()).includes('private content'),
    false
  );
  assert.strictEqual(
    readFileSync(join(directory, 'secret.txt'), 'utf8'),
    'private content'
  );
});

test('HTTP application returns a JSON 404 when no public directory exists', async (t) => {
  const baseUrl = await listen(t, {
    publicDir: join(tmpdir(), 'event-ticketing-public-directory-that-does-not-exist')
  });
  const response = await fetch(`${baseUrl}/anything.txt`);

  assert.strictEqual(response.status, 404);
  assert.deepStrictEqual(await response.json(), {
    error: {
      code: 'NOT_FOUND',
      message: 'Resource not found.'
    }
  });
});

test('server configuration defaults invalid or absent ports to 3000', () => {
  assert.strictEqual(parsePort('4567'), 4567);
  for (const value of [undefined, '', '0', '-1', '65536', '3.5', '12abc']) {
    assert.strictEqual(parsePort(value), 3000);
  }
  assert.deepStrictEqual(getConfig({ PORT: '4567' }), {
    port: 4567,
    host: 'localhost',
    secureCookies: false,
    jwtSecret: undefined,
    ticketSigningSecret: undefined,
    organizerInviteCode: undefined,
    staffInviteCode: undefined,
    authDatabasePath: resolve(process.cwd(), 'data', 'build7-auth.sqlite'),
    bookingHoldMs: 900000,
    waitlistOfferMs: 900000
  });
  assert.deepStrictEqual(getConfig({ PORT: 'invalid' }), {
    port: 3000,
    host: 'localhost',
    secureCookies: false,
    jwtSecret: undefined,
    ticketSigningSecret: undefined,
    organizerInviteCode: undefined,
    staffInviteCode: undefined,
    authDatabasePath: resolve(process.cwd(), 'data', 'build7-auth.sqlite'),
    bookingHoldMs: 900000,
    waitlistOfferMs: 900000
  });
  assert.equal(getConfig({
    TICKET_SIGNING_SECRET: 'separate-ticket-signing-secret'
  }).ticketSigningSecret, 'separate-ticket-signing-secret');
  assert.equal(getConfig({
    BOOKING_HOLD_MS: '60000',
    WAITLIST_OFFER_MS: '120000'
  }).bookingHoldMs, 60000);
  assert.equal(getConfig({
    BOOKING_HOLD_MS: '60000',
    WAITLIST_OFFER_MS: '120000'
  }).waitlistOfferMs, 120000);
  assert.throws(() => getConfig({ BOOKING_HOLD_MS: '-1' }), /BOOKING_HOLD_MS/);
});

test('server startup rejects a port already in use', async (t) => {
  const occupiedServer = createServer();
  await new Promise((resolve, reject) => {
    occupiedServer.once('error', reject);
    occupiedServer.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    occupiedServer.close((error) => error ? reject(error) : resolve());
  }));

  await assert.rejects(
    startServer({
      port: occupiedServer.address().port,
      host: '127.0.0.1',
      logger: () => {},
      appOptions: {}
    }),
    (error) => error.code === 'EADDRINUSE'
  );
});
