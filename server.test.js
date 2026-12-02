
import test from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import {
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EventBookingSystem,
  WaitlistQueue
} from './booking.js';

import {
  createApp,
  sortBookingsBySeats,
  filterBookingsByName
} from './server.js';

const projectRoot = dirname(fileURLToPath(import.meta.url));

// ==========================================
// TEST HELPERS
// ==========================================

function createDataDirectory(t, prefix = 'event-ticketing-test-') {
  const dataDirectory = mkdtempSync(join(tmpdir(), prefix));

  t.after(() =>
    rmSync(dataDirectory, { recursive: true, force: true })
  );

  return dataDirectory;
}

function createSystem(t, capacity) {
  return new EventBookingSystem(
    'Test event',
    capacity,
    join(createDataDirectory(t), 'ticketing-data.json')
  );
}

// Create a real HTTP server for API integration tests.
async function createApi(t, capacity = 10) {
  const system = createSystem(t, capacity);
  const app = createApp(system);

  const server = app.listen(0);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', resolve);
  });

  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  }));

  const { port } = server.address();

  return {
    system,
    baseUrl: `http://127.0.0.1:${port}`
  };
}

// ==========================================
// EXISTING TESTS
// ==========================================

test('Seat capacity calculation works correctly', () => {
  const totalCapacity = 50;
  const takenSeats = 12;
  const availableSeats = totalCapacity - takenSeats;

  assert.strictEqual(availableSeats, 38);
});

test('Reference code format validation', () => {
  const sampleRef = 'REF-7J3XI0';

  assert.strictEqual(sampleRef.startsWith('REF-'), true);
  assert.strictEqual(sampleRef.length, 10);
});

test('Generated reference codes have the expected format and retry collisions', (t) => {
  const system = createSystem(t, 3);
  const existingCode = system.generateReferenceCode();

  assert.match(existingCode, /^REF-[A-Z0-9]{6}$/);
  system.bookings.set(existingCode, {
    userName: 'Existing attendee',
    seats: 1
  });

  const firstResult = system.bookTicket('First attendee', 1);
  const secondResult = system.bookTicket('Second attendee', 1);

  assert.strictEqual(firstResult.success, true);
  assert.strictEqual(secondResult.success, true);
  assert.notStrictEqual(firstResult.referenceCode, existingCode);
  assert.notStrictEqual(secondResult.referenceCode, existingCode);
  assert.notStrictEqual(firstResult.referenceCode, secondResult.referenceCode);

  const originalHas = system.bookings.has.bind(system.bookings);
  let checks = 0;
  system.bookings.has = (referenceCode) => {
    checks++;
    return checks === 1 || originalHas(referenceCode);
  };

  const generatedAfterCollision = system.generateReferenceCode();
  delete system.bookings.has;

  assert.match(generatedAfterCollision, /^REF-[A-Z0-9]{6}$/);
  assert.ok(checks >= 2);
});

test('Sorting bookings by seats does not mutate original array', () => {
  const originalBookings = [
    { userName: 'Oluwademilade', seats: 4 },
    { userName: 'John', seats: 1 },
    { userName: 'Mary', seats: 3 }
  ];

  const sorted = sortBookingsBySeats(originalBookings, true);

  assert.strictEqual(sorted[0].seats, 1);
  assert.strictEqual(sorted[1].seats, 3);
  assert.strictEqual(sorted[2].seats, 4);

  assert.strictEqual(originalBookings[0].seats, 4);
});

test('Filtering bookings by attendee name does not mutate original array', () => {
  const originalBookings = [
    { userName: 'Oluwademilade', seats: 2 },
    { userName: 'John', seats: 1 },
    { userName: 'Mary', seats: 3 }
  ];

  const filtered = filterBookingsByName(originalBookings, 'John');

  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].userName, 'John');
  assert.strictEqual(originalBookings.length, 3);
});

test('Booking rejects invalid attendee names and seat counts', (t) => {
  const system = createSystem(t, 10);

  assert.strictEqual(system.bookTicket('', 1).success, false);
  assert.strictEqual(system.bookTicket('Attendee', 0).success, false);
  assert.strictEqual(system.bookTicket('Attendee', 1.5).success, false);

  assert.strictEqual(
    system.bookTicket(
      'Attendee',
      Number.MAX_SAFE_INTEGER + 1
    ).success,
    false
  );

  assert.strictEqual(
    system.bookTicket(' Attendee ', 2).booking.userName,
    'Attendee'
  );
});

test('Cancellation does not allow later waitlisted bookings to skip the first person', (t) => {
  const system = createSystem(t, 4);

  const largeBooking = system.bookTicket('Large attendee', 3);
  const smallBooking = system.bookTicket('Small attendee', 1);

  system.bookTicket('First in line', 3);
  system.bookTicket('Second in line', 1);

  const result = system.cancelTicket(smallBooking.referenceCode);

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.promotedUser, null);

  assert.deepStrictEqual(
    system.waitlist.map((entry) => entry.userName),
    ['First in line', 'Second in line']
  );

  assert.strictEqual(
    system.bookings.get(largeBooking.referenceCode).seats,
    3
  );
});

// ==========================================
// LINKED-LIST QUEUE TESTS
// ==========================================

test('Waitlist queue starts empty', () => {
  const queue = new WaitlistQueue();

  assert.strictEqual(queue.isEmpty(), true);
  assert.strictEqual(queue.length, 0);
  assert.strictEqual(queue.peek(), null);
  assert.strictEqual(queue.dequeue(), null);
});

test('Enqueue adds attendees to the back of the queue', () => {
  const queue = new WaitlistQueue();

  queue.enqueue({ userName: 'Attendee A' });
  queue.enqueue({ userName: 'Attendee B' });
  queue.enqueue({ userName: 'Attendee C' });

  assert.strictEqual(queue.length, 3);

  assert.deepStrictEqual(
    queue.toArray().map((entry) => entry.userName),
    ['Attendee A', 'Attendee B', 'Attendee C']
  );
});

test('Peek returns the first attendee without removing them', () => {
  const queue = new WaitlistQueue();

  queue.enqueue({ userName: 'First attendee' });
  queue.enqueue({ userName: 'Second attendee' });

  const first = queue.peek();

  assert.strictEqual(first.userName, 'First attendee');
  assert.strictEqual(queue.length, 2);

  assert.strictEqual(
    queue.peek().userName,
    'First attendee'
  );
});

test('Dequeue removes attendees in FIFO order', () => {
  const queue = new WaitlistQueue();

  queue.enqueue({ userName: 'First attendee' });
  queue.enqueue({ userName: 'Second attendee' });
  queue.enqueue({ userName: 'Third attendee' });

  assert.strictEqual(
    queue.dequeue().userName,
    'First attendee'
  );

  assert.strictEqual(
    queue.dequeue().userName,
    'Second attendee'
  );

  assert.strictEqual(
    queue.dequeue().userName,
    'Third attendee'
  );

  assert.strictEqual(queue.isEmpty(), true);
  assert.strictEqual(queue.length, 0);
});

test('Queue can accept new attendees after becoming empty', () => {
  const queue = new WaitlistQueue();

  queue.enqueue({ userName: 'First attendee' });
  queue.dequeue();

  assert.strictEqual(queue.isEmpty(), true);

  queue.enqueue({ userName: 'New attendee' });

  assert.strictEqual(queue.length, 1);
  assert.strictEqual(queue.peek().userName, 'New attendee');
});

// ==========================================
// BOOKING SYSTEM INTEGRATION TESTS
// ==========================================

test('New bookings cannot bypass existing waitlisted attendees', (t) => {
  const system = createSystem(t, 5);

  const existingBooking = system.bookTicket('Existing attendee', 4);

  system.bookTicket('First in line', 3);

  // One seat is available, but an earlier attendee is waiting.
  const newBooking = system.bookTicket('Later attendee', 1);

  assert.strictEqual(newBooking.success, false);

  assert.deepStrictEqual(
    system.waitlist.map((entry) => entry.userName),
    ['First in line', 'Later attendee']
  );

  assert.strictEqual(
    system.bookings.has(existingBooking.referenceCode),
    true
  );
});

test('Existing array-based JSON waitlist loads into linked-list queue', (t) => {
  const dataDirectory = mkdtempSync(
    join(tmpdir(), 'event-ticketing-legacy-')
  );

  t.after(() =>
    rmSync(dataDirectory, { recursive: true, force: true })
  );

  const dataFile = join(dataDirectory, 'ticketing-data.json');

  const legacyData = {
    eventName: 'Legacy event',
    totalCapacity: 10,
    bookings: [],
    waitlist: [
      {
        userName: 'First attendee',
        requestedSeats: 3,
        timestamp: '2026-11-30T10:00:00.000Z'
      },
      {
        userName: 'Second attendee',
        requestedSeats: 2,
        timestamp: '2026-11-30T10:01:00.000Z'
      }
    ]
  };

  writeFileSync(dataFile, JSON.stringify(legacyData, null, 2));

  const system = new EventBookingSystem(
    'Fallback event',
    5,
    dataFile
  );

  assert.ok(system.waitlist instanceof WaitlistQueue);

  assert.strictEqual(system.eventName, 'Legacy event');
  assert.strictEqual(system.totalCapacity, 10);
  assert.strictEqual(system.waitlist.length, 2);

  assert.deepStrictEqual(
    system.waitlist.map((entry) => entry.userName),
    ['First attendee', 'Second attendee']
  );

  // Verify that saving converts the linked list back into JSON array data.
  system.saveData();

  const savedData = JSON.parse(
    readFileSync(dataFile, 'utf8')
  );

  assert.ok(Array.isArray(savedData.waitlist));

  assert.deepStrictEqual(
    savedData.waitlist.map((entry) => entry.userName),
    ['First attendee', 'Second attendee']
  );
});

test('Malformed JSON persistence data falls back to empty state', (t) => {
  const dataFile = join(createDataDirectory(t), 'ticketing-data.json');
  writeFileSync(dataFile, '{invalid json');

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const system = new EventBookingSystem('Fallback event', 5, dataFile);

    assert.strictEqual(system.eventName, 'Fallback event');
    assert.strictEqual(system.totalCapacity, 5);
    assert.strictEqual(system.getBookedSeats(), 0);
    assert.strictEqual(system.bookings.size, 0);
    assert.strictEqual(system.waitlist.length, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test('Structurally invalid JSON persistence data is rejected safely', (t) => {
  const dataFile = join(createDataDirectory(t), 'ticketing-data.json');
  writeFileSync(dataFile, JSON.stringify({
    eventName: 'Corrupt event',
    totalCapacity: 10,
    bookings: [['REF-ABC123', null]],
    waitlist: []
  }));

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const system = new EventBookingSystem('Fallback event', 5, dataFile);

    assert.strictEqual(system.eventName, 'Fallback event');
    assert.strictEqual(system.totalCapacity, 5);
    assert.strictEqual(system.getBookedSeats(), 0);
    assert.strictEqual(system.bookings.size, 0);
    assert.strictEqual(system.waitlist.length, 0);
  } finally {
    console.error = originalConsoleError;
  }
});

test('Booking and waitlist state roll back when persistence fails', (t) => {
  const missingDataFile = join(
    createDataDirectory(t),
    'missing-directory',
    'ticketing-data.json'
  );
  const system = new EventBookingSystem('Test event', 1, missingDataFile);

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const bookingResult = system.bookTicket('Attendee', 1);
    assert.strictEqual(bookingResult.success, false);
    assert.strictEqual(system.bookings.size, 0);
    assert.strictEqual(system.getBookedSeats(), 0);

    const waitlistResult = system.bookTicket('Waitlisted attendee', 2);
    assert.strictEqual(waitlistResult.success, false);
    assert.strictEqual(system.waitlist.length, 0);

    const dataDirectory = createDataDirectory(t);
    const dataFile = join(dataDirectory, 'ticketing-data.json');
    const queuedSystem = new EventBookingSystem('Test event', 1, dataFile);
    queuedSystem.bookTicket('Confirmed attendee', 1);
    queuedSystem.bookTicket('First in line', 1);
    rmSync(dataDirectory, { recursive: true });

    const failedQueueUpdate = queuedSystem.bookTicket('Second in line', 1);

    assert.strictEqual(failedQueueUpdate.success, false);
    assert.deepStrictEqual(
      queuedSystem.waitlist.map((entry) => entry.userName),
      ['First in line']
    );
  } finally {
    console.error = originalConsoleError;
  }
});

test('Atomic persistence failure preserves the previously saved file', (t) => {
  const dataFile = join(createDataDirectory(t), 'ticketing-data.json');
  const system = new EventBookingSystem('Test event', 2, dataFile);
  system.bookTicket('Existing attendee', 1);
  const savedBeforeFailure = readFileSync(dataFile, 'utf8');

  const originalRenameSync = fs.renameSync;
  fs.renameSync = () => {
    throw new Error('Simulated rename failure');
  };
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const result = system.bookTicket('Unsaved attendee', 1);

    assert.strictEqual(result.success, false);
    assert.strictEqual(result.code, 'PERSISTENCE_FAILURE');
    assert.strictEqual(system.getBookedSeats(), 1);
    assert.strictEqual(system.bookings.size, 1);
    assert.strictEqual(readFileSync(dataFile, 'utf8'), savedBeforeFailure);
  } finally {
    fs.renameSync = originalRenameSync;
    console.error = originalConsoleError;
  }
});

test('Cancellation and promotion roll back when persistence fails', (t) => {
  const dataDirectory = createDataDirectory(t);
  const dataFile = join(dataDirectory, 'ticketing-data.json');
  const system = new EventBookingSystem('Test event', 2, dataFile);
  const booking = system.bookTicket('Existing attendee', 2);
  system.bookTicket('Waitlisted attendee', 1);
  rmSync(dataDirectory, { recursive: true });

  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const result = system.cancelTicket(booking.referenceCode);

    assert.strictEqual(result.success, false);
    assert.strictEqual(result.promotedUser, null);
    assert.strictEqual(system.bookings.size, 1);
    assert.strictEqual(system.getBookedSeats(), 2);
    assert.deepStrictEqual(
      system.waitlist.map((entry) => entry.userName),
      ['Waitlisted attendee']
    );
  } finally {
    console.error = originalConsoleError;
  }
});

test('Bookings and waitlist load correctly after restarting the system', (t) => {
  const dataFile = join(createDataDirectory(t), 'ticketing-data.json');
  const firstRun = new EventBookingSystem('Persistent event', 5, dataFile);
  const booking = firstRun.bookTicket('Confirmed attendee', 3);
  firstRun.bookTicket('Waitlisted attendee', 3);

  const restarted = new EventBookingSystem('Fallback event', 1, dataFile);

  assert.strictEqual(restarted.eventName, 'Persistent event');
  assert.strictEqual(restarted.totalCapacity, 5);
  assert.strictEqual(restarted.getBookedSeats(), 3);
  assert.strictEqual(
    restarted.getBooking(booking.referenceCode).userName,
    'Confirmed attendee'
  );
  assert.deepStrictEqual(
    restarted.waitlist.map((entry) => entry.userName),
    ['Waitlisted attendee']
  );
});


// ==========================================
// HTTP API INTEGRATION TESTS
// ==========================================

test('GET /api/status returns correct event information', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const response = await fetch(`${baseUrl}/api/status`);

  const data = await response.json();

  assert.strictEqual(response.status, 200);

  assert.strictEqual(data.eventName, 'Test event');
  assert.strictEqual(data.totalCapacity, 10);
  assert.strictEqual(data.takenSeats, 0);
  assert.strictEqual(data.availableSeats, 10);

  assert.deepStrictEqual(data.bookings, []);
  assert.deepStrictEqual(data.waitlist, []);
});

test('POST /api/book creates a valid booking', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const response = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Demi',
      seats: 3
    })
  });

  const data = await response.json();

  assert.strictEqual(response.status, 200);
  assert.strictEqual(data.success, true);
  assert.ok(data.referenceCode);

  // Confirm that the booking changed the actual system state.
  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 3);
  assert.strictEqual(statusData.availableSeats, 7);
  assert.strictEqual(statusData.bookings.length, 1);
});

test('POST /api/book accepts multiple bookings that exactly fill capacity', async (t) => {
  const { baseUrl } = await createApi(t, 10);
  const responses = await Promise.all([
    fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userName: 'Attendee A', seats: 6 })
    }),
    fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userName: 'Attendee B', seats: 4 })
    })
  ]);
  const results = await Promise.all(responses.map((response) => response.json()));

  assert.ok(results.every((result) => result.success));
  assert.notStrictEqual(results[0].referenceCode, results[1].referenceCode);
  assert.ok(results.every((result) => /^REF-[A-Z0-9]{6}$/.test(result.referenceCode)));

  const status = await (await fetch(`${baseUrl}/api/status`)).json();
  assert.strictEqual(status.takenSeats, 10);
  assert.strictEqual(status.availableSeats, 0);
  assert.strictEqual(status.bookings.length, 2);
});

test('Concurrent API bookings do not oversell a single server instance', async (t) => {
  const { baseUrl, system } = await createApi(t, 10);
  const responses = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      fetch(`${baseUrl}/api/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userName: `Concurrent attendee ${index}`,
          seats: 2
        })
      })
    )
  );
  const results = await Promise.all(responses.map((response) => response.json()));

  assert.strictEqual(results.filter((result) => result.success).length, 5);
  assert.strictEqual(system.getBookedSeats(), 10);
  assert.strictEqual(system.waitlist.length, 5);
});

test('POST /api/book rejects invalid booking requests', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const invalidRequests = [
    { userName: '', seats: 2 },
    { userName: '   ', seats: 2 },
    { userName: 'Demi', seats: 0 },
    { userName: 'Demi', seats: -2 },
    { userName: 'Demi', seats: 1.5 },
    { userName: 'Demi', seats: 'abc' },
    { userName: 'Demi', seats: '1.5' },
    { userName: 'Demi', seats: '2abc' },
    { userName: 'Demi', seats: '1e2' },
    { userName: '', seats: 0 }
  ];

  for (const requestBody of invalidRequests) {
    const response = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    const data = await response.json();

    assert.strictEqual(response.status, 400);
    assert.strictEqual(data.success, false);
  }

  // Invalid requests must not change the booking system.
  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 0);
  assert.strictEqual(statusData.availableSeats, 10);
  assert.strictEqual(statusData.bookings.length, 0);
});


test('POST /api/cancel successfully cancels an existing booking', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  // First, create a booking through the API.
  const bookingResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Demi',
      seats: 3
    })
  });

  const bookingData = await bookingResponse.json();

  assert.strictEqual(bookingData.success, true);

  // Cancel the booking using its reference code.
  const cancelResponse = await fetch(`${baseUrl}/api/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      refCode: bookingData.referenceCode
    })
  });

  const cancelData = await cancelResponse.json();

  assert.strictEqual(cancelResponse.status, 200);
  assert.strictEqual(cancelData.success, true);

  // Verify that the booking was actually removed.
  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 0);
  assert.strictEqual(statusData.availableSeats, 10);
  assert.strictEqual(statusData.bookings.length, 0);
});

test('POST /api/cancel rejects invalid cancellation requests', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const invalidRequests = [
    {},
    { refCode: '' },
    { refCode: '   ' },
    { refCode: 123 }
  ];

  for (const requestBody of invalidRequests) {
    const response = await fetch(`${baseUrl}/api/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    const data = await response.json();

    assert.strictEqual(response.status, 400);
    assert.strictEqual(data.success, false);
  }

  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 0);
  assert.strictEqual(statusData.availableSeats, 10);
  assert.deepStrictEqual(statusData.bookings, []);
});

test('POST /api/cancel returns 404 for an unknown booking reference', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const response = await fetch(`${baseUrl}/api/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ refCode: 'REF-XXXXXX' })
  });
  const data = await response.json();

  assert.strictEqual(response.status, 404);
  assert.strictEqual(data.success, false);
  assert.match(data.message, /Booking not found/);
});

test('API returns HTTP 500 and rolls back state when persistence fails', async (t) => {
  const { baseUrl, system } = await createApi(t, 2);
  const originalDataFile = system.dataFile;
  const failedDataFile = join(
    dirname(originalDataFile),
    'missing-directory',
    'ticketing-data.json'
  );
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    system.dataFile = failedDataFile;

    const bookResponse = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userName: 'Unsaved attendee', seats: 1 })
    });
    const bookData = await bookResponse.json();

    assert.strictEqual(bookResponse.status, 500);
    assert.strictEqual(bookData.success, false);
    assert.strictEqual(bookData.code, 'PERSISTENCE_FAILURE');
    assert.strictEqual(system.bookings.size, 0);

    system.dataFile = originalDataFile;
    const booking = system.bookTicket('Existing attendee', 2);
    system.bookTicket('Waitlisted attendee', 1);
    system.dataFile = failedDataFile;

    const cancelResponse = await fetch(`${baseUrl}/api/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refCode: booking.referenceCode })
    });
    const cancelData = await cancelResponse.json();

    assert.strictEqual(cancelResponse.status, 500);
    assert.strictEqual(cancelData.success, false);
    assert.strictEqual(cancelData.code, 'PERSISTENCE_FAILURE');
    assert.strictEqual(system.getBookedSeats(), 2);
    assert.deepStrictEqual(
      system.waitlist.map((entry) => entry.userName),
      ['Waitlisted attendee']
    );
  } finally {
    system.dataFile = originalDataFile;
    console.error = originalConsoleError;
  }
});

test('POST /api/book returns structured JSON for malformed and oversized request bodies', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  const malformedResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: '{invalid json'
  });
  const malformedData = await malformedResponse.json();

  assert.strictEqual(malformedResponse.status, 400);
  assert.match(malformedResponse.headers.get('content-type'), /application\/json/);
  assert.strictEqual(malformedData.success, false);
  assert.strictEqual(malformedData.message, 'Malformed JSON request body.');

  const oversizedResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ payload: 'x'.repeat(1024 * 101) })
  });
  const oversizedData = await oversizedResponse.json();

  assert.strictEqual(oversizedResponse.status, 413);
  assert.match(oversizedResponse.headers.get('content-type'), /application\/json/);
  assert.strictEqual(oversizedData.success, false);
  assert.strictEqual(oversizedData.message, 'Request body is too large.');
});

test('POST /api/cancel automatically promotes the first eligible waitlisted attendee', async (t) => {
  const { baseUrl } = await createApi(t, 5);

  // Step 1: Book 4 out of 5 available seats.
  const bookingResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Existing attendee',
      seats: 5
    })
  });

  const bookingData = await bookingResponse.json();

  assert.strictEqual(bookingData.success, true);

  // Step 2: Request 3 seats, forcing the attendee onto the waitlist.
  const waitlistResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Waitlisted attendee',
      seats: 3
    })
  });

  const waitlistData = await waitlistResponse.json();

  assert.strictEqual(waitlistData.success, false);

  // Step 3: Cancel the original booking.
  const cancelResponse = await fetch(`${baseUrl}/api/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      refCode: bookingData.referenceCode
    })
  });

  const cancelData = await cancelResponse.json();

  assert.strictEqual(cancelResponse.status, 200);
  assert.strictEqual(cancelData.success, true);

  // Step 4: Verify that the first waitlisted attendee was promoted.
  assert.ok(cancelData.promotedUser);

  assert.strictEqual(
    cancelData.promotedUser.booking.userName,
    'Waitlisted attendee'
  );

  assert.strictEqual(
    cancelData.promotedUser.booking.seats,
    3
  );

  // Step 5: Verify the final event state.
  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 3);
  assert.strictEqual(statusData.availableSeats, 2);
  assert.strictEqual(statusData.bookings.length, 1);
  assert.strictEqual(statusData.waitlist.length, 0);
});


test('POST /api/cancel preserves FIFO when the first waitlisted attendee cannot fit', async (t) => {
  const { baseUrl } = await createApi(t, 10);

  // Step 1: Create two existing bookings.
  const firstBookingResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Existing attendee A',
      seats: 7
    })
  });

  const firstBookingData = await firstBookingResponse.json();

  const secondBookingResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Existing attendee B',
      seats: 2
    })
  });

  const secondBookingData = await secondBookingResponse.json();

  assert.strictEqual(firstBookingData.success, true);
  assert.strictEqual(secondBookingData.success, true);

  // Step 2: First attendee requests 4 seats.
  const firstWaitlistResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'First in line',
      seats: 4
    })
  });

  assert.strictEqual(
    (await firstWaitlistResponse.json()).success,
    false
  );

  // Step 3: Second attendee requests 1 seat.
  const secondWaitlistResponse = await fetch(`${baseUrl}/api/book`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      userName: 'Second in line',
      seats: 1
    })
  });

  assert.strictEqual(
    (await secondWaitlistResponse.json()).success,
    false
  );

  // Step 4: Cancel attendee B's 2-seat booking.
  const cancelResponse = await fetch(`${baseUrl}/api/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      refCode: secondBookingData.referenceCode
    })
  });

  const cancelData = await cancelResponse.json();

  assert.strictEqual(cancelResponse.status, 200);
  assert.strictEqual(cancelData.success, true);
  assert.strictEqual(cancelData.promotedUser, null);

  // Step 5: Verify the final event state.
  const statusResponse = await fetch(`${baseUrl}/api/status`);
  const statusData = await statusResponse.json();

  assert.strictEqual(statusData.takenSeats, 7);
  assert.strictEqual(statusData.availableSeats, 3);
  assert.strictEqual(statusData.bookings.length, 1);

  assert.deepStrictEqual(
    statusData.waitlist.map((entry) => entry.userName),
    ['First in line', 'Second in line']
  );
});

test('CLI validates seat quantities and accepts valid positive integers', { timeout: 15000 }, async (t) => {
  const dataDirectory = createDataDirectory(t, 'event-ticketing-cli-');
  const child = spawn(
    process.execPath,
    [join(projectRoot, 'index.js')],
    { cwd: dataDirectory }
  );
  let stdout = '';
  let cursor = 0;
  const pendingOutput = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;

    for (let index = 0; index < pendingOutput.length; index++) {
      const pending = pendingOutput[index];
      const match = stdout.indexOf(pending.text, cursor);

      if (match !== -1) {
        cursor = match + pending.text.length;
        pendingOutput.splice(index, 1);
        pending.resolve();
        index--;
      }
    }
  });

  let resolveExit;
  let rejectExit;
  const exitPromise = new Promise((resolve, reject) => {
    resolveExit = resolve;
    rejectExit = reject;
  });
  child.once('error', rejectExit);
  child.once('close', (code) => {
    for (const pending of pendingOutput) {
      pending.reject(
        new Error(`CLI exited with code ${code} before output: ${pending.text}`)
      );
    }

    pendingOutput.length = 0;
    resolveExit(code);
  });

  const waitForOutput = (text) => {
    const match = stdout.indexOf(text, cursor);
    if (match !== -1) {
      cursor = match + text.length;
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      pendingOutput.push({ text, resolve, reject });
    });
  };

  try {
    await waitForOutput('Choose an option');
    child.stdin.write('1\n');
    await waitForOutput('Enter attendee name');
    child.stdin.write('Decimal attendee\n');
    await waitForOutput('Enter number of seats to book');
    child.stdin.write('1.5\n');
    await waitForOutput('Invalid seat number');

    await waitForOutput('Choose an option');
    child.stdin.write('1\n');
    await waitForOutput('Enter attendee name');
    child.stdin.write('Partial attendee\n');
    await waitForOutput('Enter number of seats to book');
    child.stdin.write('2abc\n');
    await waitForOutput('Invalid seat number');

    await waitForOutput('Choose an option');
    child.stdin.write('1\n');
    await waitForOutput('Enter attendee name');
    child.stdin.write('Non-numeric attendee\n');
    await waitForOutput('Enter number of seats to book');
    child.stdin.write('abc\n');
    await waitForOutput('Invalid seat number');

    await waitForOutput('Choose an option');
    child.stdin.write('1\n');
    await waitForOutput('Enter attendee name');
    child.stdin.write('Valid attendee\n');
    await waitForOutput('Enter number of seats to book');
    child.stdin.write('3\n');
    await waitForOutput('Booking successful!');

    await waitForOutput('Choose an option');
    child.stdin.end('4\n');
    const code = await exitPromise;
    assert.strictEqual(code, 0);
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
  }

  assert.strictEqual(
    (stdout.match(/Invalid seat number/g) || []).length,
    3
  );
  const savedDataFile = join(dataDirectory, 'ticketing-data.json');
  assert.strictEqual(existsSync(savedDataFile), true);

  const savedData = JSON.parse(readFileSync(savedDataFile, 'utf8'));
  assert.strictEqual(savedData.bookings.length, 1);
  assert.strictEqual(savedData.bookings[0][1].userName, 'Valid attendee');
  assert.strictEqual(savedData.bookings[0][1].seats, 3);
});
