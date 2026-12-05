import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { TicketTokenService } from '../src/lib/ticketToken.js';
import { RateLimiter } from '../src/lib/rateLimit.js';
import { SqliteAuthStore } from '../src/repositories/sqliteAuthStore.js';
import { createApplicationOptions, startServer } from '../src/server.js';
import { hashPassword } from '../src/lib/password.js';
import { NativeQrScanner } from '../public/js/pages/checkin.js';

const JWT_SECRET = 'build-9-test-jwt-secret-with-at-least-thirty-two-bytes';
const TICKET_SECRET = 'build-9-test-ticket-secret-that-is-different-and-long';
const TEST_PASSWORD_HASH = await hashPassword('build nine test password');

function temporaryDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'gather-build9-'));
  return {
    path: join(directory, 'auth.sqlite'),
    cleanup() {
      for (const suffix of ['', '-wal', '-shm']) {
        rmSync(`${join(directory, 'auth.sqlite')}${suffix}`, { force: true });
      }
      rmdirSync(directory);
    }
  };
}

async function createApi(t, { rateLimiter } = {}) {
  const database = temporaryDatabase();
  const options = createApplicationOptions({
    jwtSecret: JWT_SECRET,
    ticketSigningSecret: TICKET_SECRET,
    authDatabasePath: database.path
  });
  if (rateLimiter) {
    options.rateLimiter = rateLimiter;
  }
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    logger: () => {},
    appOptions: options
  });
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    database.cleanup();
  });
  return {
    ...options,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  };
}

function request(baseUrl, pathname, {
  method = 'GET',
  token,
  body,
  rawBody,
  headers = {}
} = {}) {
  const requestHeaders = { ...headers };
  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined || rawBody !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
  }
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers: requestHeaders,
    ...(body === undefined && rawBody === undefined
      ? {}
      : { body: rawBody ?? JSON.stringify(body) })
  });
}

async function createUser(context, role, email) {
  const user = await context.repository.createUser({
    email,
    passwordHash: TEST_PASSWORD_HASH,
    role
  });
  return { user, token: context.tokenService.sign(user) };
}

async function createPublishedEvent(context, ownerId, title = 'Build 9 event') {
  const event = await context.eventService.createEvent(ownerId, {
    title,
    city: 'Lagos',
    venue: 'Civic Centre',
    startsAt: '2030-12-05T17:00:00.000Z'
  });
  const tier = await context.eventService.addTicketTier(ownerId, event.id, {
    name: 'General',
    priceCents: 5000,
    capacity: 10
  });
  await context.eventService.publishEvent(ownerId, event.id);
  return { event, tier };
}

async function createPaidBooking(context, attendeeId, tierId) {
  const booking = await context.bookingService.createBooking(attendeeId, {
    tierId,
    quantity: 1
  });
  return context.bookingService.payBooking(
    attendeeId,
    booking.reference,
    'tok_success'
  );
}

async function assignStaff(context, organizer, eventId, staffUserId) {
  const response = await request(
    context.baseUrl,
    `/api/events/${encodeURIComponent(eventId)}/staff`,
    {
      method: 'POST',
      token: organizer.token,
      body: { staffUserId }
    }
  );
  assert.equal(response.status, 201);
  return response.json();
}

test('ticket token signs only the booking reference and issued-at timestamp', () => {
  let now = Date.parse('2026-12-02T18:00:00.000Z');
  const service = new TicketTokenService({
    secret: TICKET_SECRET,
    loginSecret: JWT_SECRET,
    clock: () => now
  });
  const token = service.sign('TKT-AB12CD34');
  const [encodedPayload] = token.split('.');
  const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));

  assert.deepEqual(Object.keys(payload).sort(), ['bookingReference', 'issuedAt']);
  assert.deepEqual(service.verify(token), {
    bookingReference: 'TKT-AB12CD34',
    issuedAt: Math.floor(now / 1000)
  });

  const [payloadPart, signature] = token.split('.');
  const editedPayload = Buffer.from(JSON.stringify({
    bookingReference: 'TKT-00000000',
    issuedAt: payload.issuedAt
  })).toString('base64url');
  assert.throws(() => service.verify(`${editedPayload}.${signature}`), { code: 'INVALID' });
  assert.throws(() => service.verify(`${payloadPart}.${'A'.repeat(43)}`), { code: 'INVALID' });
  for (const malformed of ['', 'not-a-token', `${payloadPart}.`, `${payloadPart}.${signature}.x`]) {
    assert.throws(() => service.verify(malformed), { code: 'INVALID' });
  }
  assert.throws(() => new TicketTokenService({
    secret: TICKET_SECRET,
    loginSecret: TICKET_SECRET
  }), /must differ from JWT_SECRET/);
  assert.throws(() => new TicketTokenService({ secret: 'short' }), /at least 32 bytes/);

  now += 1_000;
});

test('only the booking owner can obtain a signed ticket and only after payment', async (t) => {
  const context = await createApi(t);
  const organizer = await createUser(context, 'organizer', 'build9-organizer@example.test');
  const attendee = await createUser(context, 'attendee', 'build9-attendee@example.test');
  const otherAttendee = await createUser(context, 'attendee', 'build9-other@example.test');
  const { event, tier } = await createPublishedEvent(context, organizer.user.id);
  const pending = await context.bookingService.createBooking(attendee.user.id, {
    tierId: tier.id,
    quantity: 1
  });

  const pendingTicket = await request(
    context.baseUrl,
    `/api/bookings/${pending.reference}/ticket`,
    { token: attendee.token }
  );
  assert.equal(pendingTicket.status, 409);

  await context.bookingService.payBooking(attendee.user.id, pending.reference, 'tok_success');
  const ticketResponse = await request(
    context.baseUrl,
    `/api/bookings/${pending.reference}/ticket`,
    { token: attendee.token }
  );
  assert.equal(ticketResponse.status, 200);
  const { token } = await ticketResponse.json();
  assert.equal(context.ticketTokenService.verify(token).bookingReference, pending.reference);
  assert.equal((await context.bookingService.getBooking(attendee.user.id, pending.reference)).eventId, event.id);

  const wrongOwner = await request(
    context.baseUrl,
    `/api/bookings/${pending.reference}/ticket`,
    { token: otherAttendee.token }
  );
  assert.equal(wrongOwner.status, 403);
});

test('staff check-in admits once and duplicate response preserves the first timestamp', async (t) => {
  const context = await createApi(t);
  const organizer = await createUser(context, 'organizer', 'checkin-owner@example.test');
  const attendee = await createUser(context, 'attendee', 'checkin-attendee@example.test');
  const staff = await createUser(context, 'staff', 'checkin-staff@example.test');
  const { event, tier } = await createPublishedEvent(context, organizer.user.id);
  await assignStaff(context, organizer, event.id, staff.user.id);
  const booking = await createPaidBooking(context, attendee.user.id, tier.id);
  const { token } = await (await request(
    context.baseUrl,
    `/api/bookings/${booking.reference}/ticket`,
    { token: attendee.token }
  )).json();

  const first = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staff.token,
    body: { token, eventId: event.id }
  });
  assert.equal(first.status, 200);
  const admitted = await first.json();
  assert.equal(admitted.admitted, true);
  assert.ok(Number.isFinite(Date.parse(admitted.checkedInAt)));

  const duplicate = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staff.token,
    body: { token, eventId: event.id }
  });
  assert.equal(duplicate.status, 409);
  const duplicateBody = await duplicate.json();
  assert.equal(duplicateBody.error.code, 'DUPLICATE');
  assert.equal(duplicateBody.error.checkedInAt, admitted.checkedInAt);

  const storedBooking = await context.repository.getBookingByReference(booking.reference);
  assert.equal(storedBooking.status, 'checked_in');
  assert.equal(storedBooking.checkedInAt, admitted.checkedInAt);
});

test('check-in rejects forged, cancelled, refunded, wrong-event, and unauthorized scans', async (t) => {
  const context = await createApi(t);
  const organizer = await createUser(context, 'organizer', 'reject-owner@example.test');
  const attendee = await createUser(context, 'attendee', 'reject-attendee@example.test');
  const staffOne = await createUser(context, 'staff', 'reject-staff-one@example.test');
  const staffTwo = await createUser(context, 'staff', 'reject-staff-two@example.test');
  const { event: eventOne, tier: tierOne } = await createPublishedEvent(
    context,
    organizer.user.id,
    'First event'
  );
  const { event: eventTwo, tier: tierTwo } = await createPublishedEvent(
    context,
    organizer.user.id,
    'Second event'
  );
  await assignStaff(context, organizer, eventOne.id, staffOne.user.id);
  await assignStaff(context, organizer, eventTwo.id, staffTwo.user.id);

  const bookingOne = await createPaidBooking(context, attendee.user.id, tierOne.id);
  const tokenOne = (await (await request(
    context.baseUrl,
    `/api/bookings/${bookingOne.reference}/ticket`,
    { token: attendee.token }
  )).json()).token;
  const bookingTwo = await createPaidBooking(context, attendee.user.id, tierTwo.id);
  const tokenTwo = (await (await request(
    context.baseUrl,
    `/api/bookings/${bookingTwo.reference}/ticket`,
    { token: attendee.token }
  )).json()).token;

  const forged = `${tokenOne.slice(0, -1)}${tokenOne.endsWith('A') ? 'B' : 'A'}`;
  const forgedResponse = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staffOne.token,
    body: { token: forged, eventId: eventOne.id }
  });
  assert.equal(forgedResponse.status, 400);
  assert.equal((await forgedResponse.json()).error.code, 'INVALID');

  const wrongEvent = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staffOne.token,
    body: { token: tokenTwo, eventId: eventOne.id }
  });
  assert.equal(wrongEvent.status, 400);
  assert.equal((await wrongEvent.json()).error.code, 'INVALID');

  const assignedElsewhere = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staffTwo.token,
    body: { token: tokenOne, eventId: eventOne.id }
  });
  assert.equal(assignedElsewhere.status, 403);
  assert.equal((await assignedElsewhere.json()).error.code, 'FORBIDDEN');

  const attendeeScan = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: attendee.token,
    body: { token: tokenOne, eventId: eventOne.id }
  });
  assert.equal(attendeeScan.status, 403);
  const organizerScan = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: organizer.token,
    body: { token: tokenOne, eventId: eventOne.id }
  });
  assert.equal(organizerScan.status, 403);

  const pending = await context.bookingService.createBooking(attendee.user.id, {
    tierId: tierOne.id,
    quantity: 1
  });
  const neverPaidToken = context.ticketTokenService.sign(pending.reference);
  await context.bookingService.cancelBooking(attendee.user.id, pending.reference);
  const cancelledScan = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staffOne.token,
    body: { token: neverPaidToken, eventId: eventOne.id }
  });
  assert.equal(cancelledScan.status, 400);
  assert.equal((await cancelledScan.json()).error.code, 'INVALID');

  await context.bookingService.cancelBooking(attendee.user.id, bookingOne.reference);
  const refundedScan = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    token: staffOne.token,
    body: { token: tokenOne, eventId: eventOne.id }
  });
  assert.equal(refundedScan.status, 400);
  assert.equal((await refundedScan.json()).error.code, 'INVALID');
});

test('simultaneous scans admit exactly once and SQLite conditional updates serialize separate connections', async (t) => {
  const context = await createApi(t);
  const organizer = await createUser(context, 'organizer', 'race-owner@example.test');
  const attendee = await createUser(context, 'attendee', 'race-attendee@example.test');
  const staffOne = await createUser(context, 'staff', 'race-staff-one@example.test');
  const staffTwo = await createUser(context, 'staff', 'race-staff-two@example.test');
  const { event, tier } = await createPublishedEvent(context, organizer.user.id);
  await assignStaff(context, organizer, event.id, staffOne.user.id);
  await assignStaff(context, organizer, event.id, staffTwo.user.id);
  const booking = await createPaidBooking(context, attendee.user.id, tier.id);
  const token = (await (await request(
    context.baseUrl,
    `/api/bookings/${booking.reference}/ticket`,
    { token: attendee.token }
  )).json()).token;

  const responses = await Promise.all([staffOne, staffTwo].map((staff) =>
    request(context.baseUrl, '/api/checkin', {
      method: 'POST',
      token: staff.token,
      body: { token, eventId: event.id }
    })
  ));
  assert.equal(responses.filter((response) => response.status === 200).length, 1);
  assert.equal(responses.filter((response) => response.status === 409).length, 1);

  const database = temporaryDatabase();
  const seed = new SqliteAuthStore(database.path);
  seed.recordPaidTicket('TKT-1234ABCD', 'event-concurrent');
  seed.commit();
  seed.close();
  const moduleUrl = new URL('../src/repositories/sqliteAuthStore.js', import.meta.url).href;
  const workerSource = `
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { SqliteAuthStore } = await import(workerData.moduleUrl);
      const store = new SqliteAuthStore(workerData.databasePath);
      parentPort.postMessage('ready');
      await new Promise((resolve) => parentPort.once('message', resolve));
      const updated = store.atomicCheckIn(
        'TKT-1234ABCD',
        'event-concurrent',
        workerData.checkedInAt
      );
      store.commit();
      parentPort.postMessage({ updated });
      store.close();
    })().catch((error) => parentPort.postMessage({ error: error.message }));
  `;
  const workers = [0, 1].map((index) => new Worker(workerSource, {
    eval: true,
    workerData: {
      moduleUrl,
      databasePath: database.path,
      checkedInAt: `2026-12-02T19:35:0${index}.000Z`
    }
  }));
  try {
    const ready = workers.map((worker) => new Promise((resolve, reject) => {
      worker.once('message', (message) => message === 'ready'
        ? resolve()
        : reject(new Error(message.error ?? 'Check-in worker failed to initialize.')));
      worker.once('error', reject);
    }));
    await Promise.all(ready);
    const results = workers.map((worker) => new Promise((resolve, reject) => {
      worker.once('message', (message) => message?.error
        ? reject(new Error(message.error))
        : resolve(message.updated));
      worker.once('error', reject);
    }));
    workers.forEach((worker) => worker.postMessage('scan'));
    const updated = await Promise.all(results);
    assert.equal(updated.filter(Boolean).length, 1);

    const verify = new SqliteAuthStore(database.path);
    const ticket = verify.findTicketAdmission('TKT-1234ABCD');
    assert.equal(ticket.status, 'checked_in');
    assert.ok(['2026-12-02T19:35:00.000Z', '2026-12-02T19:35:01.000Z'].includes(ticket.checkedInAt));
    verify.close();
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
    database.cleanup();
  }
});

test('login throttling counts failed credentials, while check-in throttling still counts requests by IP', async (t) => {
  let now = 1000;
  const rateLimiter = new RateLimiter({
    clock: () => now,
    limits: {
      login: { maxRequests: 1, maxFailuresPerIp: 10, windowMs: 60_000 },
      checkin: { maxRequests: 1, windowMs: 60_000 }
    }
  });
  const context = await createApi(t, { rateLimiter });

  // Malformed payloads are rejected before a credential check and must not
  // consume the failed-password allowance.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const malformedLogin = await request(context.baseUrl, '/api/auth/login', {
      method: 'POST',
      rawBody: '{',
      headers: { 'Content-Type': 'application/json' }
    });
    assert.equal(malformedLogin.status, 400);
    assert.equal((await malformedLogin.json()).error.code, 'INVALID_JSON');
  }

  const failedLogin = await request(context.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'missing@example.test', password: 'a valid but incorrect password' }
  });
  assert.equal(failedLogin.status, 401);
  assert.equal((await failedLogin.json()).error.code, 'INVALID_CREDENTIALS');

  const limitedLogin = await request(context.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'missing@example.test', password: 'a valid but incorrect password' }
  });
  assert.equal(limitedLogin.status, 429);
  assert.equal(limitedLogin.headers.get('retry-after'), '60');
  assert.match((await limitedLogin.json()).error.message, /unsuccessful sign-in attempts/i);

  const malformedCheckin = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    rawBody: '{',
    headers: { 'Content-Type': 'application/json' }
  });
  assert.equal(malformedCheckin.status, 400);
  const limitedCheckin = await request(context.baseUrl, '/api/checkin', {
    method: 'POST',
    rawBody: '{',
    headers: { 'Content-Type': 'application/json' }
  });
  assert.equal(limitedCheckin.status, 429);

  const health = await request(context.baseUrl, '/health');
  assert.equal(health.status, 200);
  now += 60_000;
  assert.equal(rateLimiter.consume('login', '127.0.0.1').allowed, true);
});

test('security headers are applied to static, API, and error responses', async (t) => {
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    logger: () => {},
    appOptions: {}
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  for (const path of ['/checkin.html', '/health', '/api/missing']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(response.headers.get('content-security-policy'), /worker-src 'self' blob:/);
    assert.doesNotMatch(response.headers.get('content-security-policy'), /unsafe-inline/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  }
});

test('QR encoder validates inputs, selects versions, supports UTF-8 and round-trips matrices', async () => {
  const {
    createQrMatrix,
    decodeQrMatrix,
    validateQrText,
    validateTicketQrToken
  } = await import('../public/js/qr.js');

  assert.throws(() => validateQrText(''), RangeError);
  assert.throws(() => validateQrText('😀'.repeat(300)), RangeError);
  assert.throws(() => validateTicketQrToken('booking-reference-only'), TypeError);
  assert.throws(() => validateTicketQrToken('bad token'), TypeError);
  assert.equal(validateTicketQrToken('payload.signature'), 'payload.signature');

  for (const text of [
    'A',
    'ticket.payload-ABC_123',
    'eyJib29raW5nUmVmZXJlbmNlIjoiVEtULUFCMjNDREVGIiwiaXNzdWVkYXQiOjE3OTY0MDAwMDB9.signature',
    'こんにちは',
    'A'.repeat(200)
  ]) {
    const qr = createQrMatrix(text);
    assert.equal(qr.errorCorrection, 'L');
    assert.equal(qr.dimensions, 17 + qr.version * 4);
    assert.ok(qr.matrix.length >= 21);
    assert.equal(qr.matrix.length, qr.matrix[0].length);
    assert.equal(decodeQrMatrix(qr), text);
  }

  const shortQr = createQrMatrix('A');
  const longQr = createQrMatrix('A'.repeat(200));
  assert.equal(shortQr.version, 1);
  assert.ok(longQr.version > shortQr.version);

  const first = createQrMatrix('deterministic.token');
  const second = createQrMatrix('deterministic.token');
  assert.deepEqual(first.matrix, second.matrix);
});

test('browser-compatible QR scanner uses its fallback decoder and handles camera errors and shutdown', async () => {
  const video = { srcObject: null };
  const detected = [];
  const errors = [];
  let fakeScanner;

  class FakeQrScanner {
    constructor(targetVideo, onDecode, options) {
      this.video = targetVideo;
      this.onDecode = onDecode;
      this.options = options;
      this.started = false;
      this.stopped = false;
      this.destroyed = false;
      fakeScanner = this;
    }
    async start() { this.started = true; }
    stop() { this.stopped = true; }
    destroy() { this.destroyed = true; this.stopped = true; }
  }

  const environment = {
    isSecureContext: true,
    requestAnimationFrame: () => 1
  };
  const scanner = new NativeQrScanner({
    video,
    mediaDevices: { getUserMedia: async () => ({}) },
    environment,
    scannerLoader: async () => ({ default: FakeQrScanner }),
    onDecode: (token) => detected.push(token),
    onError: (message) => errors.push(message)
  });

  assert.equal(scanner.isSupported, true);
  assert.equal(await scanner.start(), true);
  assert.equal(scanner.isRunning, true);
  assert.equal(fakeScanner.video, video);
  assert.equal(fakeScanner.options.preferredCamera, 'environment');
  assert.equal(fakeScanner.options.returnDetailedScanResult, true);

  fakeScanner.onDecode({
    data: 'eyJib29raW5nUmVmZXJlbmNlIjoiVEtULUFCMjNDREVGIiwiaXNzdWVkYXQiOjE3OTY0MDAwMDB9.aBCdEfGh'
  });
  assert.equal(detected.length, 1);
  assert.equal(scanner.isRunning, false);
  assert.equal(fakeScanner.stopped, true);
  assert.deepEqual(errors, []);
  scanner.destroy();
  assert.equal(fakeScanner.destroyed, true);

  const deniedErrors = [];
  class DeniedScanner extends FakeQrScanner {
    async start() {
      const error = new Error('denied');
      error.name = 'NotAllowedError';
      throw error;
    }
  }
  const denied = new NativeQrScanner({
    video,
    mediaDevices: { getUserMedia: async () => ({}) },
    environment,
    scannerLoader: async () => ({ default: DeniedScanner }),
    onDecode: () => {},
    onError: (message) => deniedErrors.push(message)
  });
  assert.equal(await denied.start(), false);
  assert.match(deniedErrors[0], /permission was denied/i);

  const unsupportedErrors = [];
  const unsupported = new NativeQrScanner({
    video,
    mediaDevices: null,
    environment,
    scannerLoader: async () => ({ default: FakeQrScanner }),
    onDecode: () => {},
    onError: (message) => unsupportedErrors.push(message)
  });
  assert.equal(unsupported.isSupported, false);
  assert.equal(await unsupported.start(), false);
  assert.match(unsupportedErrors[0], /camera access is unavailable/i);

  const missingLibraryErrors = [];
  const missingLibrary = new NativeQrScanner({
    video,
    mediaDevices: { getUserMedia: async () => ({}) },
    environment,
    scannerLoader: async () => { throw new Error('missing module'); },
    onDecode: () => {},
    onError: (message) => missingLibraryErrors.push(message)
  });
  assert.equal(await missingLibrary.start(), false);
  assert.match(missingLibraryErrors[0], /missing module/i);
});



test('repeated successful sign-in and sign-out cycles do not trigger login throttling', async (t) => {
  const context = await createApi(t);
  const email = 'repeat-cycle@example.test';
  const password = 'repeat login test password';
  const signup = await request(context.baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email, password }
  });
  assert.equal(signup.status, 201);

  for (let index = 0; index < 6; index += 1) {
    const login = await request(context.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email, password, role: 'attendee' }
    });
    assert.equal(login.status, 200, `successful login cycle ${index + 1} must not be blocked`);
    const { token } = await login.json();
    const logout = await request(context.baseUrl, '/api/auth/logout', {
      method: 'POST',
      token
    });
    assert.equal(logout.status, 200, `logout cycle ${index + 1} must succeed`);
  }
});
